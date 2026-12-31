// Shows as a package the AI Importer reads (FT-0325; version 2 since V2.2.5), so they can move to another environment, Demo Mode included. Pure and
// client-safe. Only what the contract carries is written: the shows, their venues, lineups, set times and groups. Nothing about members is read
// for it at all. Presales are left out, because importing one announces it. A poster is a reference to a file, without the image.
import { BILLINGS, IMPORT_LIMITS, parseManifest, type ImportManifest } from '@/lib/show-import/contract'
import { localText } from '@/lib/show-import/times'
import { fileWords } from '@/lib/show-import/package-words'
import { SHOW_TIME_ZONE } from '@/lib/show-calendar'
import { showClockOf } from '@/lib/time'
import { suggestTimeZone } from '@/lib/venue-time-zone'

export interface PackageVenueRow { id: string; name: string; city: string; address: string | null; region: string | null; country: string | null; time_zone: string | null }
export interface PackageShowRow {
  title: string; date_time: string; city: string; venue: string
  ticket_url: string | null; ticket_provider: string | null; notes: string | null; poster_url: string | null; google_photos_url: string | null
  place: PackageVenueRow | null
  group: { id: string; name: string; type: string | null; description: string | null } | null
  lineup: ReadonlyArray<{ id: string; slot: number; billed_name: string; billing: string | null; set_tag: string | null; b2b_group: number | null
    artist: { id: string; artist_name: string; spotify_id: string | null; apple_music_url: string | null; soundcloud_url: string | null; disambiguation: string | null } | null }>
  items: ReadonlyArray<{ kind: string; label: string | null; entry_id: string | null; stage: string | null; starts_at: string; ends_at: string | null }>
}

const BILLING_OF: Record<string, (typeof BILLINGS)[number]> = { Headliner: 'headliner', Support: 'support', Local: 'local' }
const text = (value: string | null | undefined, max: number) => (value && value.trim() ? value.trim().slice(0, max) : null)
/** Only the fields that have a value. */
const filled = <T extends object>(fields: T) => Object.fromEntries(Object.entries(fields).filter(([, value]) => value !== null && value !== undefined && value !== '')) as { [K in keyof T]?: NonNullable<T[K]> }

/** The poster's place inside a package: posters/<show-title>.<its own extension>. */
export function posterReference(title: string, posterUrl: string | null): string | null {
  const extension = posterUrl?.split(/[?#]/)[0].match(/\.(jpe?g|png|webp)$/i)?.[1]?.toLowerCase()
  return extension ? `posters/${fileWords(title, 'show')}.${extension}` : null
}

/** Null when the shows cannot be written in the importer's own contract, which checks the result. */
export function buildPackage(rows: readonly PackageShowRow[]): ImportManifest | null {
  const venues = new Map<string, ImportManifest['venues'][number]>()
  const artists = new Map<string, ImportManifest['artists'][number]>()
  const groups = new Map<string, NonNullable<ImportManifest['groups']>[number]>()
  const posters = new Map<string, string>()

  const venueRef = ({ place, venue, city }: PackageShowRow) => {
    const key = place?.id ?? `${venue}|${city}`
    if (!venues.has(key)) venues.set(key, { ref: `venue-${venues.size + 1}`, name: (place?.name ?? venue).slice(0, 300), city: (place?.city ?? city).slice(0, 100), ...filled({ address: text(place?.address, 300), region: place?.region, country: place?.country, time_zone: place?.time_zone }) })
    return venues.get(key)!.ref
  }
  const artistRef = ({ artist, billed_name }: PackageShowRow['lineup'][number]) => {
    const key = artist?.id ?? `name:${billed_name.trim().toLowerCase()}`
    if (!artists.has(key)) {
      artists.set(key, { ref: `artist-${artists.size + 1}`, name: (artist?.artist_name ?? billed_name).trim().slice(0, 300), ...filled({
        spotify_id: /^[A-Za-z0-9]{22}$/.test(artist?.spotify_id ?? '') ? artist!.spotify_id : null, apple_music_url: text(artist?.apple_music_url, 500), soundcloud_url: text(artist?.soundcloud_url, 500), disambiguation: text(artist?.disambiguation, 80) }) })
    }
    return artists.get(key)!
  }
  const groupRef = ({ group }: PackageShowRow) => {
    if (!group) return null
    if (!groups.has(group.id)) groups.set(group.id, { ref: `group-${groups.size + 1}`, name: group.name.slice(0, 200), type: group.type === 'tour' || group.type === 'festival' ? group.type : 'other', ...filled({ description: text(group.description, 2000) }) })
    return groups.get(group.id)!.ref
  }
  /** Shows with one image share a file; another image under the same title gets a number. */
  const posterRef = ({ title, poster_url }: PackageShowRow) => {
    const wanted = posterReference(title, poster_url)
    if (!wanted) return null
    if (posters.has(poster_url!)) return posters.get(poster_url!)!
    const taken = new Set(posters.values())
    let path = wanted
    for (let n = 2; taken.has(path); n++) path = wanted.replace(/(\.\w+)$/, `-${n}$1`)
    posters.set(poster_url!, path)
    return path
  }

  const shows = rows.map((row, index): ImportManifest['shows'][number] => {
    const zone = row.place?.time_zone ?? null
    const { date, time } = showClockOf(row.date_time, zone)
    const when = (item: { starts_at: string; ends_at: string | null; stage: string | null }) => ({ starts: localText(item.starts_at, zone), ...filled({ ends: item.ends_at && localText(item.ends_at, zone), stage: text(item.stage, 80) }) })
    const flags: string[] = []
    const guess = zone ? null : suggestTimeZone(row.place?.city ?? row.city, row.place ?? {})
    if (guess && guess !== SHOW_TIME_ZONE) flags.push('The venue has no time zone in Show Tracker, so the times here are Eastern Time.')
    const lineup: ImportManifest['shows'][number]['lineup'] = []
    for (const entry of [...row.lineup].sort((a, b) => a.slot - b.slot)) {
      if (!entry.billed_name.trim()) continue
      const artist = artistRef(entry)
      const billed = text(entry.billed_name, 300)
      const base = { artist: artist.ref, billing: BILLING_OF[entry.billing ?? ''] ?? 'support', ...filled({ billed_name: billed !== artist.name ? billed : null, set_label: text(entry.set_tag, 40), b2b: entry.b2b_group }) }
      // The package has one set for each entry: an artist with several is listed that often.
      const sets = row.items.filter((item) => item.kind === 'set' && item.entry_id === entry.id).sort((a, b) => a.starts_at.localeCompare(b.starts_at))
      lineup.push({ ...base, ...(sets[0] ? when(sets[0]) : {}) }, ...sets.slice(1).map((set) => ({ ...base, b2b: undefined, ...when(set) })))
    }
    if (lineup.length > IMPORT_LIMITS.lineup) {
      flags.push(`The lineup has ${lineup.length} entries; a package holds ${IMPORT_LIMITS.lineup}, so the rest is left out.`)
      lineup.length = IMPORT_LIMITS.lineup
    }
    const byName = row.items.filter((item) => item.kind === 'set' && !row.lineup.some(({ id }) => id === item.entry_id)).map(({ label }) => label?.trim() || 'a set')
    if (byName.length) flags.push(text(`${byName.length === 1 ? 'One set stands' : `${byName.length} sets stand`} in the timetable by name only and ${byName.length === 1 ? 'is' : 'are'} not in this package: ${byName.join(', ')}`, 300)!)
    const schedule = row.items.filter((item) => item.kind !== 'set').map((item) => (item.kind === 'doors'
      ? { kind: 'doors' as const, ...filled({ label: text(item.label, 200) }), ...when(item) } : { kind: 'other' as const, label: text(item.label, 200) ?? 'Timetable entry', ...when(item) }))
    return {
      import_id: `show-${index + 1}`, title: row.title.slice(0, 300), date, time, venue: venueRef(row), lineup, ...(schedule.length ? { schedule } : {}),
      ...filled({ group: groupRef(row), ticket_url: text(row.ticket_url, 2048), ticket_provider: row.ticket_provider, photos_url: text(row.google_photos_url, 2048), notes: text(row.notes, 2000), poster: posterRef(row) }),
      ...(flags.length ? { review_flags: flags } : {}),
    }
  })
  const manifest: ImportManifest = {
    schema_version: 2, source: 'Exported from Show Tracker. Poster images and presales are not included.',
    venues: [...venues.values()], artists: [...artists.values()], ...(groups.size ? { groups: [...groups.values()] } : {}), shows,
  }
  const checked = parseManifest(JSON.stringify(manifest))
  return checked.ok ? checked.manifest : null
}
