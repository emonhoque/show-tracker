import { codeOf, JournalError, type ErrorCode, type JournalApi, type SaveResult } from './client'
import { photoIdsOf, type CardLayout } from './document'
import type { Draft, StoredPhoto } from './drafts'

/*
 * Saving a card. The order matters more than anything else here: photos that are not on the card, and the draft, leave the device only after an
 * answer of the server that names this save, this card and exactly these photos. Whatever goes wrong before that leaves everything on the device.
 */

export type SaveOutcome =
  /** Confirmed. The draft is off the device, or, where the device refused that, is tidied when the Journal opens again. */
  | { state: 'saved'; result: SaveResult; draft: Draft }
  /** Not saved, as far as anybody knows; everything is still here. */
  | { state: 'kept'; why: ErrorCode; draft: Draft }
  /** Somebody saved this card elsewhere: the member chooses. */
  | { state: 'changed'; revision: number; draft: Draft }
  /** There is another card for this show. */
  | { state: 'exists'; cardId: string; draft: Draft }

export interface SaveTools {
  api: JournalApi
  /** The photos in memory. A photo that gets a new number is added under it. */
  photos: Map<string, StoredPhoto>
  /** The small picture of the card, as JPEG. */
  preview: (draft: Draft) => Promise<ArrayBuffer>
  /** Writes the draft to the device. May fail: then the draft is in memory alone, as it was before. */
  keep: (draft: Draft) => Promise<unknown>
  /** Takes the draft and all its photos off the device. */
  drop: (cardId: string) => Promise<unknown>
  /** Photos sent so far, and all there are to send. */
  onProgress?: (done: number, all: number) => void
  newId?: () => string
}

const same = (a: readonly string[], b: readonly string[]) => a.length === b.length && new Set([...a, ...b]).size === a.length
/** Whether an answer is about this very save. Anything else counts as no answer. */
const confirms = (result: SaveResult, saveId: string, draft: Draft) => result.saveId === saveId && result.cardId === draft.cardId && Number.isInteger(result.revision) && same(result.photoIds, photoIdsOf(draft.layout))

const quietly = async (work: Promise<unknown>) => { try { await work } catch { /* reported nowhere: the caller holds the same draft in memory */ } }

/** Whether a draft was saved after all: for one whose attempt never got its answer, before anything else is done with it. */
export async function settleSaving(draft: Draft, api: JournalApi): Promise<{ draft: Draft; saved: SaveResult | null }> {
  if (!draft.saving) return { draft, saved: null }
  const { saveId, change } = draft.saving, result = await api.saved(saveId)
  if (change === draft.change) return { draft, saved: result && confirms(result, saveId, draft) ? result : null }
  // Changed since: what was saved is older than the draft, which goes on from there under a new number.
  return { draft: { ...draft, saving: undefined, ...(result ? { baseRevision: result.revision } : { earlier: saveId }) }, saved: null }
}

const ROUNDS = 4
export async function saveDraft(start: Draft, tools: SaveTools): Promise<SaveOutcome> {
  const { api, photos, keep, drop } = tools, newId = tools.newId ?? (() => crypto.randomUUID())
  let draft = start
  const step = async (next: Draft) => { draft = next; await quietly(keep(next)) }
  const confirmed = async (result: SaveResult): Promise<SaveOutcome> => { await quietly(drop(draft.cardId)); return { state: 'saved', result, draft } }
  const renamed = (id: string) => {
    if (id === draft.saving!.previewId) return step({ ...draft, saving: { ...draft.saving!, previewId: newId(), previewSent: false } })
    const next = newId(), photo = photos.get(id)
    if (photo) photos.set(next, photo) // the old number stays: Undo may still know it
    return step(renamePhoto(draft, id, next))
  }

  try {
    const settled = await settleSaving(draft, api)
    draft = settled.draft
    if (settled.saved) return await confirmed(settled.saved)
    await step({ ...draft, saving: draft.saving ?? { saveId: newId(), change: draft.change, previewId: newId(), previewSent: false } })

    for (let round = 0; round < ROUNDS; round++) {
      if (!await sendMissing()) continue
      const { saveId, previewId } = draft.saving!
      let result: SaveResult
      try {
        result = await api.save({ saveId, cardId: draft.cardId, showId: draft.showId, baseRevision: draft.baseRevision, layout: draft.layout, notes: draft.notes, previewId, photoIds: photoIdsOf(draft.layout) })
      } catch (error) {
        const code = codeOf(error), detail = error instanceof JournalError ? error.detail : {}
        if (code === 'missing_photos' && detail.photoIds?.length) { for (const id of detail.photoIds) await renamed(id); continue }
        if (code === 'revision' && detail.revision !== undefined) {
          if (draft.earlier && (await api.saved(draft.earlier))?.revision === detail.revision) { await step({ ...draft, baseRevision: detail.revision, earlier: undefined }); continue }
          return { state: 'changed', revision: detail.revision, draft: await released() }
        }
        if (code === 'card_exists' && detail.cardId) return { state: 'exists', cardId: detail.cardId, draft: await released() }
        // No answer, or one that says nothing: the server may have carried it out.
        const found = code === 'offline' || code === 'failed' ? await api.saved(saveId) : null
        if (found && confirms(found, saveId, draft)) return await confirmed(found)
        throw error
      }
      if (confirms(result, saveId, draft)) return await confirmed(result)
      return { state: 'kept', why: 'failed', draft }
    }
    return { state: 'kept', why: 'conflict', draft }
  } catch (error) {
    return { state: 'kept', why: codeOf(error), draft }
  }

  /** The server decided against this attempt: the next one is another. */
  async function released() { await step({ ...draft, saving: undefined }); return draft }

  /** Sends what the server does not have. False when something got a new number and is still to be sent. */
  async function sendMissing(): Promise<boolean> {
    const waiting = photoIdsOf(draft.layout).filter((id) => !draft.sent.includes(id)), all = waiting.length + 1
    let done = 0
    const send = async (kind: 'photo' | 'preview', id: string, bytes: () => ArrayBuffer | Promise<ArrayBuffer>) => {
      try { await api.sendPhoto({ photoId: id, cardId: draft.cardId, kind, bytes: await bytes() }) } catch (error) {
        if (codeOf(error) !== 'conflict') throw error
        await renamed(id) // the number is taken or its file is being deleted; it is sent under the new one in the next round
        return false
      }
      return true
    }
    tools.onProgress?.(done, all)
    for (const id of waiting) {
      const photo = photos.get(id)
      if (!photo) throw new JournalError('not_a_jpeg')
      if (await send('photo', id, () => photo.bytes)) await step({ ...draft, sent: [...draft.sent, id] })
      tools.onProgress?.(++done, all)
    }
    if (!draft.saving!.previewSent && await send('preview', draft.saving!.previewId, () => tools.preview(draft))) await step({ ...draft, saving: { ...draft.saving!, previewSent: true } })
    tools.onProgress?.(all, all)
    return draft.saving!.previewSent && photoIdsOf(draft.layout).every((id) => draft.sent.includes(id))
  }
}

/** The draft with another number for a photo. */
export function renamePhoto(draft: Draft, from: string, to: string): Draft {
  const swap = (id: string) => (id === from ? to : id)
  const layout: CardLayout = { ...draft.layout, pieces: draft.layout.pieces.map((piece) => (piece.kind === 'photo' && piece.photo === from ? { ...piece, photo: to } : piece)), ...(draft.layout.poster === from && { poster: to }) }
  return { ...draft, layout, photos: draft.photos.map(swap), sent: draft.sent.filter((id) => id !== from), replaced: [...(draft.replaced ?? []), from], ...(draft.spare && { spare: draft.spare.map(swap) }), ...(draft.poster && { poster: swap(draft.poster) }) }
}
