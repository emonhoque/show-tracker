// Shows whose venue has another name today (V2.3.1). A venue that is renamed leaves its shows as they were written, which is right for a night
// that really happened under the old name and wrong for one that never did. The check writes the present name of each such show's venue as if a
// file had said so, and the ordinary review asks about every one. Pure.
import type { TransferFile } from '@/lib/data-transfer/file'
import { asText, type TransferRecords } from '@/lib/data-transfer/kinds'
import { nameKey, sameCity } from '@/lib/entity-names'

export function venueNameFile({ records, venues = [] }: TransferRecords): TransferFile {
  const byId = new Map(venues.map((venue) => [venue.id, venue]))
  const rows = records.flatMap((show, at) => {
    const venue = show.venue_id ? byId.get(show.venue_id) : undefined
    if (!venue) return []
    const renamed = nameKey(venue.name) !== nameKey(asText(show.values.venue)), elsewhere = !sameCity(venue.city, asText(show.values.city))
    return renamed || elsewhere ? [{ line: at + 1, id: show.id, slug: null, check: null, values: { venue: venue.name, city: elsewhere ? venue.city : asText(show.values.city) } }] : []
  })
  return { kind: 'shows', format: 'json', rows, ignored: [] }
}
