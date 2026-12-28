import type { JournalApi } from './client'
import { photoIdsOf } from './document'
import { claimDrafts, dropDraft, keepDraft, type Draft } from './drafts'
import { previewOf } from './image'
import { forgetCard, rememberCard } from './open'
import type { Pictures } from './photos'
import { saveDraft, type SaveOutcome } from './save'
import { shelveCard } from './shelf'

/** Saves a card with its small picture and, once it is confirmed, puts it on the shelf and into memory. */
export async function saveCard({ member, api, draft, pictures, onProgress }: { member: string; api: JournalApi; draft: Draft; pictures: Pictures; onProgress?: (done: number, all: number) => void }): Promise<SaveOutcome> {
  await claimDrafts(member).catch(() => {})
  let picture: Blob | null = null
  const draw = async ({ layout, facts }: Draft) => { await pictures.show(photoIdsOf(layout)); return previewOf({ layout, facts, photo: pictures.get }) }
  const outcome = await saveDraft(draft, {
    api, photos: pictures.photos, keep: (next) => keepDraft(member, next, pictures.photos), drop: dropDraft, onProgress,
    async preview(next) { picture = await draw(next); return picture.arrayBuffer() },
  })
  if (outcome.state !== 'saved') { forgetCard(); return outcome }
  const { draft: done, result } = outcome, ids = [...result.photoIds]
  const saved: Draft = { ...done, baseRevision: result.revision, photos: ids, sent: ids, spare: undefined, saving: undefined, earlier: undefined, replaced: undefined, picture: undefined, ...(done.poster && !ids.includes(done.poster) && { poster: undefined }) }
  // Without a picture of this very save, everything is asked again.
  const small = picture ?? await draw(done).catch(() => null)
  shelveCard(member, { id: result.cardId, showId: done.showId, revision: result.revision, facts: done.facts, previewUrl: small && URL.createObjectURL(small), updatedAt: new Date().toISOString() })
  // After the shelf: emptying that empties this too.
  rememberCard(member, { draft: saved, photos: new Map([...pictures.photos].filter(([id]) => ids.includes(id))), changed: false })
  return outcome
}
