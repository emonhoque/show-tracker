import 'server-only'
import type { CardFacts } from '@/lib/journal/document'
import { imageName } from '@/lib/journal/image-name'
import { photoAddresses } from '@/lib/journal/server/photos.server'
import { readOwn, type Own } from '@/lib/personal-export/own.server'
import type { ExportPhotos } from '@/lib/personal-export/photos'

/** The addresses open the photos for whoever holds them, so only as long as a download takes. */
const ADDRESS_SECONDS = 15 * 60

/** The photos on the member's Journal cards, oldest night first, each with an address made with the member's own rights. Previews and photos of no card are left out. */
export async function readExportPhotos(own: Pick<Own, 'db' | 'userId'>): Promise<ExportPhotos> {
  const [cards, photos] = await Promise.all([
    readOwn<{ id: string; facts: CardFacts }>(own, 'journal_cards', 'id, facts', ['id']),
    readOwn<{ id: string; card_id: string | null; kind: string; file: string; bytes: number }>(own, 'journal_photos', 'id, card_id, kind, file, bytes', ['id']),
  ])
  const onCards = photos.filter(({ card_id, kind }) => card_id && kind === 'photo'), addresses = await photoAddresses(own.db, onCards.map(({ file }) => file), ADDRESS_SECONDS)
  const names = new Map<string, number>(), found: ExportPhotos = { photos: [], missing: 0 }
  for (const { id, facts } of cards.sort((a, b) => a.facts.day.localeCompare(b.facts.day))) {
    const mine = onCards.filter(({ card_id }) => card_id === id)
    if (!mine.length) continue
    const name = imageName(facts).replace(/\.jpg$/, ''), times = (names.get(name) ?? 0) + 1
    names.set(name, times)
    mine.forEach(({ file, bytes }, at) => {
      const url = addresses.get(file)
      if (url) found.photos.push({ path: `${times > 1 ? `${name}-${times}` : name}/photo-${at + 1}.jpg`, url, bytes })
      else found.missing++
    })
  }
  return found
}
