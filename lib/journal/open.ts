import { JournalError, type JournalApi, type JournalCard, type SaveResult } from './client'
import { LIMITS, photoIdsOf, type CardFacts, type CardLayout } from './document'
import { dropDraft, openDraft, type Draft, type StoredPhoto } from './drafts'
import { followFacts } from './draw/designs'
import { settleSaving } from './save'
import { readImageInfo } from '@/lib/image-file'

// Opening a card to change it: the unfinished one on this device, else the saved one with all its photos.

export interface OpenedCard {
  draft: Draft
  photos: Map<string, StoredPhoto>
  /** False for a saved card nobody has changed yet: it does not become a draft by being opened. */
  changed: boolean
}
export type Opening = OpenedCard | { saved: SaveResult; draft: Draft }

/** A card that was just begun, or just seen, for the page that opens next. It also carries a draft where the device keeps nothing. */
let inHand: { member: string; opened: OpenedCard } | null = null
export function handOver(member: string, opened: OpenedCard) { inHand = { member, opened } }

const factsEqual = (a: CardFacts, b: CardFacts) => JSON.stringify([a.showName, a.day, a.venue, a.city, a.code, a.artists, a.stamp]) === JSON.stringify([b.showName, b.day, b.venue, b.city, b.code, b.artists, b.stamp])

/** The photos of a saved card. One whose file is missing stays out: its place is shown empty. */
export async function readPhotos(card: JournalCard, api: JournalApi, ids: readonly string[] = photoIdsOf(card.layout)): Promise<Map<string, StoredPhoto>> {
  const photos = new Map<string, StoredPhoto>()
  await Promise.all(card.photos.filter(({ id }) => ids.includes(id)).map(async ({ id, url }) => {
    if (!url) return
    try {
      const bytes = await api.picture(url), info = readImageInfo(new Uint8Array(bytes))
      if (info?.width && info.height) photos.set(id, { bytes, w: info.width, h: info.height })
    } catch (error) { if (error instanceof JournalError && error.code === 'offline') throw error }
  }))
  return photos
}

/** A saved card as a draft. When its show was corrected meanwhile, the printed lines follow it. */
export function draftOf(card: JournalCard, photos: ReadonlyMap<string, StoredPhoto>, posterUrl?: string | null): { draft: Draft; changed: boolean } {
  const corrected = card.showFacts !== null && !factsEqual(card.facts, card.showFacts), facts = card.showFacts ?? card.facts
  // A photo whose file is lost would make every save fail: its place is empty from now on.
  const whole: CardLayout = { ...card.layout, pieces: card.layout.pieces.map((piece) => (piece.kind === 'photo' && piece.photo && !photos.has(piece.photo) ? { ...piece, photo: null } : piece)) }
  const layout = corrected ? followFacts(whole, facts) : whole, ids = photoIdsOf(layout)
  return {
    changed: corrected,
    draft: {
      cardId: card.id, showId: card.showId, baseRevision: card.revision, facts, layout, notes: card.notes.slice(0, LIMITS.notes), photos: ids, sent: ids, change: 1, updatedAt: new Date().toISOString(),
      ...(layout.poster && ids.includes(layout.poster) && { poster: layout.poster }), ...((posterUrl ?? card.posterUrl) && { posterUrl: (posterUrl ?? card.posterUrl)! }),
    },
  }
}

/** Opens a card. `saved` when it turns out that the draft had been saved after all; its draft is off the device then. */
export async function openCard(member: string, cardId: string, api: JournalApi): Promise<Opening> {
  if (inHand?.member === member && inHand.opened.draft.cardId === cardId) { const { opened } = inHand; inHand = null; return opened }
  inHand = null
  const kept = await openDraft(member, cardId).catch(() => null)
  if (kept) {
    // Without an answer the draft is opened as it is; the question is asked again before it is saved.
    const { draft, saved } = await settleSaving(kept.draft, api).catch(() => ({ draft: kept.draft, saved: null }))
    if (saved) { await dropDraft(cardId).catch(() => {}); return { saved, draft } }
    const lost = photoIdsOf(draft.layout).filter((id) => !kept.photos.has(id))
    if (!lost.length) return { draft, photos: kept.photos, changed: true }
    // A photo the device lost is still with the saved card, if it was on it.
    const card = draft.baseRevision > 0 ? await api.card(cardId).catch(() => null) : null
    if (card) for (const [id, photo] of await readPhotos(card, api, lost).catch(() => new Map<string, StoredPhoto>())) kept.photos.set(id, photo)
    const layout: CardLayout = { ...draft.layout, pieces: draft.layout.pieces.map((piece) => (piece.kind === 'photo' && piece.photo && !kept.photos.has(piece.photo) ? { ...piece, photo: null } : piece)) }
    return { draft: { ...draft, layout, photos: draft.photos.filter((id) => kept.photos.has(id)) }, photos: kept.photos, changed: true }
  }
  const card = await api.card(cardId), photos = await readPhotos(card, api)
  return { ...draftOf(card, photos), photos }
}

/** The same draft for another card of the same show, whose content it replaces when it is saved. */
export const moveDraft = (draft: Draft, cardId: string, revision: number): Draft => ({ ...draft, cardId, baseRevision: revision, sent: [], saving: undefined, earlier: undefined, change: draft.change + 1 })
