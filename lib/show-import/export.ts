// One show as a Show Tracker import package (FT-0325): the same shows.json the Bulk Importer reads (schema_version 1), so a show can
// move between environments, Demo Mode included. Pure and client-safe. Only what the importer's contract carries is written:
// the show's own fields, its venue, its lineup and its group. Nothing about members is read here at all (no RSVPs, tickets,
// expenses, notes of members or names), so nothing private can leak by omission. The poster is a reference to a file in the
// package's posters folder: the JSON carries no image bytes.
import { formatInTimeZone } from 'date-fns-tz'
import { BILLINGS, IMPORT_LIMITS, IMPORT_SCHEMA_VERSION, parseManifest, type ImportManifest } from '@/lib/show-import/contract'
import { SHOW_TIME_ZONE } from '@/lib/show-calendar'

export interface ExportShow {
  id: string; title: string; date_time: string; city: string; venue: string
  ticket_url: string | null; ticket_provider: string | null; notes: string | null; poster_url: string | null
}
export interface ExportVenue { name: string; city: string; address: string | null }
export interface ExportLineupRow { billed_name: string; billing: string | null; artist: { artist_name: string; spotify_id: string | null; disambiguation: string | null } | null }
export interface ExportGroup { name: string; type: 'tour' | 'festival' | 'other'; description: string | null }

const BILLING_OF: Record<string, (typeof BILLINGS)[number]> = { Headliner: 'headliner', Support: 'support', Local: 'local' }
const text = (value: string | null | undefined, max: number) => (value && value.trim() ? value.trim().slice(0, max) : null)

/** The poster's reference inside a package: posters/<show-title>.<its own extension>. The image itself is not in the JSON. */
export function posterReference(title: string, posterUrl: string | null): string | null {
  if (!posterUrl) return null
  const extension = posterUrl.split(/[?#]/)[0].match(/\.(jpe?g|png|webp)$/i)?.[1]?.toLowerCase()
  if (!extension) return null
  const name = title.normalize('NFKD').replace(/\p{M}+/gu, '').replace(/[^A-Za-z0-9]+/g, '-').replace(/^-+|-+$/g, '').toLowerCase().slice(0, 60) || 'show'
  return `posters/${name}.${extension}`
}

/** The package for one show, checked against the importer's own contract before it is returned. Null when the show cannot be expressed in it. */
export function buildShowExport(input: { show: ExportShow; venue: ExportVenue | null; lineup: readonly ExportLineupRow[]; group: ExportGroup | null }): ImportManifest | null {
  const { show, group } = input
  const venue = input.venue ?? { name: show.venue, city: show.city, address: null }
  const artists = new Map<string, ImportManifest['artists'][number]>()
  const entries: ImportManifest['shows'][number]['lineup'] = []
  const flags: string[] = []
  for (const row of input.lineup) {
    const name = text(row.artist?.artist_name ?? row.billed_name, 300)
    if (!name) continue
    const key = `${name.toLowerCase()}|${row.artist?.disambiguation ?? ''}`
    if (!artists.has(key)) {
      artists.set(key, {
        ref: `artist-${artists.size + 1}`, name,
        ...(row.artist?.spotify_id && /^[A-Za-z0-9]{22}$/.test(row.artist.spotify_id) ? { spotify_id: row.artist.spotify_id } : {}),
        ...(text(row.artist?.disambiguation, 80) ? { disambiguation: text(row.artist?.disambiguation, 80) } : {}),
      })
    }
    const ref = artists.get(key)!.ref
    if (entries.some((entry) => entry.artist === ref)) continue
    const billed = text(row.billed_name, 300)
    entries.push({ artist: ref, billing: BILLING_OF[row.billing ?? ''] ?? 'support', ...(billed && billed !== name ? { billed_name: billed } : {}) })
  }
  if (entries.length > IMPORT_LIMITS.lineup) {
    flags.push(`The lineup has ${entries.length} acts; the importer takes ${IMPORT_LIMITS.lineup}, so the rest were left out.`)
    entries.length = IMPORT_LIMITS.lineup
  }
  const manifest: ImportManifest = {
    schema_version: IMPORT_SCHEMA_VERSION,
    source: 'Exported from Show Tracker (one show). Poster images are not included.',
    venues: [{ ref: 'venue-1', name: venue.name.slice(0, 300), city: venue.city.slice(0, 100), ...(text(venue.address, 300) ? { address: text(venue.address, 300) } : {}) }],
    artists: [...artists.values()],
    ...(group ? { groups: [{ ref: 'group-1', name: group.name.slice(0, 200), type: group.type, ...(text(group.description, 2000) ? { description: text(group.description, 2000) } : {}) }] } : {}),
    shows: [{
      import_id: 'show-1',
      title: show.title.slice(0, 300),
      date: formatInTimeZone(show.date_time, SHOW_TIME_ZONE, 'yyyy-MM-dd'),
      time: formatInTimeZone(show.date_time, SHOW_TIME_ZONE, 'HH:mm'),
      venue: 'venue-1',
      lineup: entries,
      ...(group ? { group: 'group-1' } : {}),
      ...(text(show.ticket_url, 2048) ? { ticket_url: text(show.ticket_url, 2048) } : {}),
      ...(show.ticket_provider ? { ticket_provider: show.ticket_provider } : {}),
      ...(text(show.notes, 500) ? { notes: text(show.notes, 500) } : {}),
      ...(posterReference(show.title, show.poster_url) ? { poster: posterReference(show.title, show.poster_url) } : {}),
      ...(flags.length ? { review_flags: flags } : {}),
    }],
  }
  const checked = parseManifest(JSON.stringify(manifest))
  return checked.ok ? checked.manifest : null
}

/** A safe download name: show-<title>.json. */
export const showExportFileName = (title: string) =>
  `show-${title.normalize('NFKD').replace(/\p{M}+/gu, '').replace(/[^A-Za-z0-9]+/g, '-').replace(/^-+|-+$/g, '').toLowerCase().slice(0, 60) || 'export'}.json`
