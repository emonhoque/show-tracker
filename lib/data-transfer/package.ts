// A show package read as corrections of shows that exist already (V2.3.1, FT-0406). The AI Importer leaves the title, start, venue and lineup of a
// past show as they are; here the same file goes through the review of a directory file. A package has no ids: each show is found by its title
// and date (lib/data-transfer/match.ts), and one that is not found is left out. Nothing is created. Pure.
import type { FileRow, TransferFile } from '@/lib/data-transfer/file'
import { parseManifest } from '@/lib/show-import/contract'

/** What a package can say and this review does not compare. */
const NOT_COMPARED = ['group', 'schedule', 'presales', 'poster'] as const

export function readPackageAsCorrections(text: string): { ok: true; file: TransferFile } | { ok: false; error: string } {
  const read = parseManifest(text)
  if (!read.ok) return { ok: false, error: `${read.issues[0].path ? `${read.issues[0].path}: ` : ''}${read.issues[0].message}${read.issues.length > 1 ? ` There ${read.issues.length === 2 ? 'is 1 more problem' : `are ${read.issues.length - 1} more problems`}; the AI Importer lists them all.` : ''}` }
  const { manifest } = read
  if (manifest.schema_version === 1) return { ok: false, error: 'This package is of the first version, which wrote every time as Eastern. Prepare it again with the present kit.' }
  const venues = new Map(manifest.venues.map((venue) => [venue.ref, venue])), artists = new Map(manifest.artists.map((artist) => [artist.ref, artist]))
  const ignored = new Set<string>()
  const rows = manifest.shows.map((show, index): FileRow => {
    for (const key of NOT_COMPARED) if (Array.isArray(show[key]) ? show[key].length : show[key]) ignored.add(key)
    const venue = venues.get(show.venue)!
    const said = { title: show.title, date: show.date, time: show.time, venue: venue.name, city: venue.city, ticket_link: show.ticket_url, ticket_provider: show.ticket_provider, photo_link: show.photos_url, notes: show.notes }
    return {
      line: index + 1, id: null, slug: null, check: null,
      values: Object.fromEntries(Object.entries(said).flatMap(([key, value]) => (value?.trim() ? [[key, value.trim()]] : []))),
      lineup: show.lineup.map((entry) => {
        if (entry.b2b) ignored.add('b2b')
        return {
          entry_id: null, artist: (entry.billed_name ?? artists.get(entry.artist)!.name).trim(), artist_id: null, billing: entry.billing, set_label: entry.set_label?.trim() || null,
          sets: entry.starts ? [{ set_id: null, starts: entry.starts, ends: entry.ends ?? null, stage: entry.stage?.trim() || null }] : [],
        }
      }),
    }
  })
  return { ok: true, file: { kind: 'shows', format: 'json', rows, ignored: [...ignored] } }
}
