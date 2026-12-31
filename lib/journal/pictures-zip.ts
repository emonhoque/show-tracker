import { canvasFile } from '@/lib/artwork/canvas'
import { downloadFile } from '@/lib/download'
import { createStoredZip } from '@/lib/show-import/zip'
import type { CardSummary, JournalApi } from './client'
import { photoIdsOf, textOf } from './document'
import { drawPicture } from './draw/card'
import { imageName } from './image-name'
import { readPhotos, draftOf } from './open'
import { Pictures } from './photos'

// The pictures of one year as a ZIP, put together in the browser: every card as an image, and the member's photos on it, whole. The words are in the
// personal export.

export async function saveYear({ year, cards, api, prepare, onProgress, signal }: {
  year: string; cards: readonly CardSummary[]; api: JournalApi
  /** Loads the lettering and the stamp of a card. */
  prepare: (words: string, facts: CardSummary['facts']) => Promise<unknown>
  onProgress: (done: number) => void
  signal: AbortSignal
}): Promise<{ missing: number }> {
  const files: { path: string; bytes: Uint8Array }[] = [], names = new Set<string>()
  let missing = 0
  for (const [index, { id }] of cards.entries()) {
    signal.throwIfAborted()
    onProgress(index)
    const card = await api.card(id), photos = await readPhotos(card, api), { draft: { layout, facts } } = draftOf(card, photos), pictures = new Pictures(), ids = photoIdsOf(layout)
    missing += card.photos.length - photos.size
    try {
      for (const [photo, stored] of photos) pictures.add(photo, stored)
      await Promise.all([prepare([JSON.stringify(facts), ...textOf(layout)].join(' '), facts), pictures.show(ids)])
      const image = await canvasFile(drawPicture({ layout, facts, photo: pictures.get }, 2160), 'image/jpeg', 0.92)
      if (!image) throw new Error('This device could not make the picture of a card.')
      let folder = imageName(facts).replace(/\.jpg$/, '')
      for (let n = 2; names.has(folder); n++) folder = `${imageName(facts).replace(/\.jpg$/, '')}-${n}`
      names.add(folder)
      files.push({ path: `${folder}/card.jpg`, bytes: new Uint8Array(await image.arrayBuffer()) }, ...ids.flatMap((photo, n) => { const stored = photos.get(photo); return stored ? [{ path: `${folder}/photo-${n + 1}.jpg`, bytes: new Uint8Array(stored.bytes) }] : [] }))
    } finally { pictures.end() }
  }
  signal.throwIfAborted()
  onProgress(cards.length)
  downloadFile(new Blob([createStoredZip(files) as Uint8Array<ArrayBuffer>], { type: 'application/zip' }), `journal-pictures-${year}.zip`)
  return { missing }
}
