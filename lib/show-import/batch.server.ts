import 'server-only'
import { createHash } from 'node:crypto'
import type { SupabaseClient } from '@supabase/supabase-js'
import { z } from 'zod'
import { readChanges } from '@/lib/data-transfer/save.server'
import { isCalendarTimeZone } from '@/lib/calendar-time-zone'
import type { Value } from '@/lib/data-transfer/kinds'
import { demoRestriction } from '@/lib/demo/restrictions'
import { isSpotifyImageUrl, spotifyArtistUrl } from '@/lib/entities'
import { presaleSchema } from '@/lib/presale-schemas'
import { PRESALE_MIN_LEAD_MINUTES, PRESALE_TYPES, presaleInstant } from '@/lib/presales'
import { GROUP_TYPES, IMPORT_LIMITS } from '@/lib/show-import/contract'
import { clockProblem, localInstant, withinShow } from '@/lib/show-import/times'
import { getArtist, isSpotifyConfigured } from '@/lib/spotify'
import { showProviderSchema } from '@/lib/ticket-schemas'
import { appDay, zoneOfShow } from '@/lib/show-calendar'
import { showLocalToUTC } from '@/lib/time'
import { validateCity, validateDate, validateNotes, validateTime, validateTitle, validateUrl, validateVenue } from '@/lib/validation'
import { sameClock, zoneDoubt, type VenuePlace } from '@/lib/venue-time-zone'

// The server side of an approved package (MAINT-17, V2.2.5). The browser's review is not trusted: every value is validated again with the rules of
// Add Show and of the directory files, a linked venue's current name, city and time zone decide what the show's text and clocks mean, and the
// result is what public.run_show_package receives. The digest identifies the approved batch, so that running it again changes nothing.

const key = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/)
const uuid = z.string().uuid()
const hash = z.string().regex(/^[0-9a-f]{64}$/)
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/)
const clock = z.string().regex(/^\d{4}-\d{2}-\d{2}T([01]\d|2[0-3]):[0-5]\d$/)
const value = z.union([z.string().max(5000), z.array(z.string().max(300)).max(50), z.null()])
const changes = z.record(z.string().max(40), z.strictObject({ from: value, to: value })).optional()
const zone = z.string().max(100).nullable()
/** The zone the package names for a venue, and the one an administrator confirmed. Absent from a page that was open before this release. */
const askedZones = z.strictObject({ package: zone, confirmed: zone }).optional()
const stage = z.string().max(80).nullable()
const entrySchema = z.strictObject({
  artist: key.nullable(), name: z.string().max(300), position: z.enum(['Headliner', 'Support', 'Local']),
  set_label: z.string().max(40).nullable(), b2b: z.number().int().min(1).max(200).nullable(), starts: clock.nullable(), ends: clock.nullable(), stage,
})
const timetable = z.array(z.strictObject({ kind: z.enum(['doors', 'other']), label: z.string().max(200).nullable(), starts: clock, ends: clock.nullable(), stage })).max(100)
const presales = z.array(z.strictObject({
  type: z.enum(PRESALE_TYPES), starts: clock, time_zone: z.string().max(100), provider: z.string().max(60), link: z.string().max(500).nullable(), code: z.string().max(40).nullable(), shareable: z.boolean(),
})).max(20)

export const batchSchema = z.strictObject({
  venues: z.array(z.union([
    z.strictObject({ key, zones: askedZones, id: uuid, changes }),
    z.strictObject({ key, zones: askedZones, create: z.strictObject({ name: z.string().max(300), city: z.string().max(100), address: z.string().max(300).nullable(),
      region: z.string().max(100).nullable(), country: z.string().max(60).nullable(), time_zone: zone, other_names: z.array(z.string().max(300)).max(20) }) }),
  ])).max(IMPORT_LIMITS.venues),
  artists: z.array(z.union([
    z.strictObject({ key, id: uuid, changes }),
    z.strictObject({ key, create: z.strictObject({ name: z.string().max(300), disambiguation: z.string().max(80).nullable(),
      spotify_id: z.string().regex(/^[A-Za-z0-9]{22}$/).nullable(), apple_music: z.string().max(500).nullable(), soundcloud: z.string().max(500).nullable() }) }),
  ])).max(IMPORT_LIMITS.artists),
  groups: z.array(z.union([
    z.strictObject({ key, id: uuid }),
    z.strictObject({ key, create: z.strictObject({ name: z.string().max(200), type: z.enum(GROUP_TYPES), description: z.string().max(2000).nullable() }) }),
  ])).max(IMPORT_LIMITS.groups),
  shows: z.array(z.strictObject({
    import_id: key,
    title: z.string().max(300),
    date: day,
    time: z.string().max(5),
    /** The zone the administrator saw the time in. */
    zone,
    venue: key,
    group: key.nullable(),
    ticket_url: z.string().max(2048).nullable(),
    ticket_provider: z.string().max(40).nullable(),
    notes: z.string().max(2000).nullable(),
    photos_url: z.string().max(2048).nullable(),
    poster: hash.nullable(),
    lineup: z.array(entrySchema).max(IMPORT_LIMITS.lineup),
    schedule: timetable,
    presales,
    separate: z.array(z.union([uuid, z.string().regex(/^pkg:[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/)])).max(200),
  })).max(IMPORT_LIMITS.shows),
  updates: z.array(z.strictObject({
    import_id: key,
    id: uuid,
    date: day,
    match: z.strictObject({
      title: z.string().max(300), date_time: z.string().max(64), time_local: z.string().max(25),
      venue: z.string().max(300), city: z.string().max(100), venue_id: uuid.nullable(), series_id: uuid.nullable(),
    }),
    zone,
    revision: z.number().int().min(0).max(2147483647),
    expected: z.strictObject({
      ticket_url: z.string().max(2048).nullable().optional(), ticket_provider: z.string().max(100).nullable().optional(),
      google_photos_url: z.string().max(2048).nullable().optional(), poster_url: z.string().max(2048).nullable().optional(),
    }),
    patch: z.strictObject({ ticket_url: z.string().max(2048).optional(), ticket_provider: z.string().max(40).optional(), google_photos_url: z.string().max(2048).optional() }),
    poster: hash.nullable(),
    lineup: z.array(entrySchema.extend({ distinct: z.boolean().optional() })).max(IMPORT_LIMITS.lineup),
    sets: z.array(z.strictObject({ entry_id: uuid, item_id: uuid.nullable(),
      was: z.strictObject({ starts_at: z.string().max(64), ends_at: z.string().max(64).nullable() }).nullable(), starts: clock, ends: clock.nullable(), stage })).max(IMPORT_LIMITS.lineup),
    schedule: timetable,
    presales,
  })).max(IMPORT_LIMITS.shows),
})
export type BatchRequest = z.infer<typeof batchSchema>
type Entry = z.infer<typeof entrySchema>

/** A venue, artist or group as private.apply_directory_change takes it; without `set` an existing one is only used. */
interface DirectoryRecord { key: string; id?: string; expected?: Record<string, Value>; set?: Record<string, Value> }
interface TimedEntry { starts_at: string; ends_at: string | null; stage: string | null }
interface Extras {
  schedule: Array<TimedEntry & { kind: string; label: string }>
  presales: Array<{ type: string; starts_at: string; time_zone: string; provider: string; link: string | null; code: string | null }>
}
interface LineupEntry { artist: string | null; name: string; position: string; set_tag: string | null; b2b_group: number | null }

export interface PreparedBatch {
  payload: {
    venues: DirectoryRecord[]
    artists: DirectoryRecord[]
    groups: DirectoryRecord[]
    shows: Array<Extras & {
      import_id: string; date: string; zone: string | null
      show: { title: string; date_time: string; time_local: string; venue: string; city: string; ticket_url: string | null; ticket_provider: string | null; google_photos_url: string | null; notes: string | null }
      venue: string; group: string | null; poster: string | null
      lineup: LineupEntry[]
      sets: Array<TimedEntry & { slot: number }>
      separate: string[]
    }>
    updates: Array<Extras & {
      import_id: string; id: string; match: BatchRequest['updates'][number]['match']; zone: string | null; revision: number
      expected: BatchRequest['updates'][number]['expected']; set: BatchRequest['updates'][number]['patch']; poster: string | null
      lineup: Array<LineupEntry & { distinct?: boolean }>
      sets: Array<TimedEntry & { entry_id?: string; added?: number; item_id?: string | null; was?: { starts_at: string; ends_at: string | null } | null }>
    }>
  }
  digest: string
  posters: string[]
}

export type PrepareResult = { ok: true; batch: PreparedBatch } | { ok: false; status: number; error: string }

const isRealDate = (value: string) => {
  const parsed = new Date(value + 'T00:00:00Z')
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value
}

/** A value of a package that cannot be used; the message says which show it belongs to. */
class Refused extends Error {}
const refuse = (message: string): never => { throw new Refused(message) }

/** Clocks of the venue as instants. */
function timed(label: string, entry: { starts: string; ends: string | null; stage: string | null }, start: Date, at: string | null): TimedEntry {
  const starts = localInstant(entry.starts, at)
  const ends = entry.ends ? localInstant(entry.ends, at) : null
  if (Number.isNaN(starts.getTime()) || (ends && Number.isNaN(ends.getTime())) || clockProblem(entry.starts, at) === 'missing' || (entry.ends && clockProblem(entry.ends, at) === 'missing')) refuse(`${label} has a time that does not exist.`)
  if (!withinShow(starts, start)) refuse(`${label} must be within a day of the show.`)
  if (ends && (ends <= starts || ends.getTime() - starts.getTime() > 86_400_000)) refuse(`${label} must end after it starts.`)
  return { starts_at: starts.toISOString(), ends_at: ends?.toISOString() ?? null, stage: entry.stage?.trim() || null }
}

function readExtras(show: Pick<BatchRequest['shows'][number], 'schedule' | 'presales'>, start: Date, at: string | null): Extras {
  if (show.presales.length && demoRestriction('presaleReminder')) refuse('presales cannot be added in the demo.')
  return {
    schedule: show.schedule.map((entry) => {
      const label = entry.label?.trim() || (entry.kind === 'doors' ? 'Doors' : refuse('every timetable entry needs a name.'))
      return { kind: entry.kind, label, ...timed(`“${label}”`, entry, start, at) }
    }),
    presales: show.presales.map((entry) => {
      const parsed = presaleSchema.safeParse({ type: entry.type, startsLocal: entry.starts, timeZone: entry.time_zone, provider: entry.provider, link: entry.link, code: entry.code, codeIsShareable: entry.shareable })
      if (!parsed.success) return refuse(`presale: ${parsed.error.issues[0]?.message ?? 'check the details'}.`)
      const starts = presaleInstant(parsed.data.startsLocal, parsed.data.timeZone)
      if (!starts) return refuse('the start of a presale does not exist in its time zone.')
      if (starts.getTime() < Date.now() + PRESALE_MIN_LEAD_MINUTES * 60_000) refuse(`a presale must start more than ${PRESALE_MIN_LEAD_MINUTES} minutes from now.`)
      return { type: parsed.data.type, starts_at: starts.toISOString(), time_zone: parsed.data.timeZone, provider: parsed.data.provider, link: parsed.data.link, code: parsed.data.code }
    }),
  }
}

function readLineup(entries: readonly Entry[], artists: ReadonlySet<string>): LineupEntry[] {
  const shared = (group: number) => entries.filter((entry) => entry.b2b === group).length > 1
  return entries.map((entry) => {
    const name = entry.name.trim()
    if (!name || name.length > 200) refuse('every artist needs a name of 1 to 200 characters.')
    if (entry.artist && !artists.has(entry.artist)) refuse('an artist is not part of the import.')
    return { artist: entry.artist, name, position: entry.position, set_tag: entry.set_label?.trim() || null, b2b_group: entry.b2b !== null && shared(entry.b2b) ? entry.b2b : null }
  })
}

const asCreated = (values: Record<string, Value>) => Object.fromEntries(Object.entries(values).map(([field, to]) => [field, { from: null, to }]))

/**
 * Validates, sanitizes and normalizes an approved batch on the administrator's session. Existing venues are read so that the shows store their
 * current name and city, as Add Show does; a missing one refuses the batch. Spotify is NOT called here, so the digest of one approved batch is
 * stable between the start of an import and its run.
 */
export async function prepareBatch(supabase: SupabaseClient, input: unknown): Promise<PrepareResult> {
  const parsed = batchSchema.safeParse(input)
  if (!parsed.success) return { ok: false, status: 400, error: 'The import request is not valid. Reload the page and open the package again.' }
  const batch = parsed.data
  const fail = (error: string, status = 400): PrepareResult => ({ ok: false, status, error })

  const unique = (keys: string[]) => new Set(keys).size === keys.length
  const count = batch.shows.length + batch.updates.length
  if (count < 1 || count > IMPORT_LIMITS.shows) return fail('The import has no shows or too many.')
  if (!unique(batch.venues.map((v) => v.key)) || !unique(batch.artists.map((a) => a.key)) || !unique(batch.groups.map((g) => g.key))
    || !unique([...batch.shows, ...batch.updates].map((s) => s.import_id)) || !unique(batch.updates.map((s) => s.id))
    || [batch.venues, batch.artists].some((list) => !unique(list.flatMap((item) => ('id' in item && item.changes ? [item.id] : []))))) return fail('The import lists something twice.')

  const linked = batch.venues.flatMap((v) => ('id' in v ? [v.id] : []))
  interface VenueRow { name: string; city: string; region: string | null; country: string | null; time_zone: string | null }
  const found = new Map<string, VenueRow>()
  if (linked.length) {
    const { data, error } = await supabase.from('venues').select('id, name, city, region, country, time_zone').in('id', linked)
    if (error) return fail('Could not check the venues. Try again.', 500)
    for (const row of data ?? []) found.set(row.id as string, row as unknown as VenueRow)
  }

  const venueText = new Map<string, { name: string; city: string; zone: string | null }>()
  /** Venues whose clock is unknown, or speaks against their place or the package, and which nobody confirmed. */
  const unconfirmed = new Map<string, string>()
  const checkZone = (venue: (typeof batch.venues)[number], name: string, place: VenuePlace, zone: string | null) => {
    const read = zoneOfShow(zone)
    if (venue.zones?.confirmed === read) return
    const named = 'id' in venue ? venue.zones?.package : null
    if (('id' in venue && zone ? null : zoneDoubt(place, zone)) || (isCalendarTimeZone(named) && !sameClock(named, read))) unconfirmed.set(venue.key, name.trim())
  }
  const venues: DirectoryRecord[] = []
  for (const venue of batch.venues) {
    const read = readChanges('venues', 'id' in venue ? venue.changes ?? {} : asCreated(venue.create), 'id' in venue)
    if (!read.ok) return fail(`${'id' in venue ? found.get(venue.id)?.name ?? 'A venue' : venue.create.name.trim() || 'A new venue'}: ${read.error}`)
    if ('id' in venue) {
      const row = found.get(venue.id)
      if (!row) return fail('A venue chosen for this import no longer exists. Review the import again.', 409)
      if (read.set.name !== undefined || read.set.city !== undefined) return fail('A package cannot rename a venue.')
      venues.push({ key: venue.key, id: venue.id, ...(venue.changes ? { expected: read.expected, set: read.set } : {}) })
      const zone = read.set.time_zone === undefined ? row.time_zone ?? null : read.set.time_zone as string | null
      venueText.set(venue.key, { name: row.name, city: row.city, zone })
      checkZone(venue, row.name, row, zone)
    } else {
      venues.push({ key: venue.key, set: read.set })
      const { name, city, region, country, time_zone } = read.set as unknown as VenueRow
      venueText.set(venue.key, { name, city, zone: time_zone })
      checkZone(venue, name, { city, region, country }, time_zone)
    }
  }

  const artists: DirectoryRecord[] = []
  for (const artist of batch.artists) {
    const create = 'create' in artist ? artist.create : null
    const read = readChanges('artists', create ? asCreated({ name: create.name, note: create.disambiguation, spotify: create.spotify_id && spotifyArtistUrl(create.spotify_id), apple_music: create.apple_music, soundcloud: create.soundcloud }) : ('changes' in artist && artist.changes) || {}, !create)
    if (!read.ok) return fail(`${create ? create.name.trim() || 'A new artist' : 'An artist'}: ${read.error}`)
    if (!create && Object.keys(read.set).some((column) => column !== 'apple_music_url' && column !== 'soundcloud_url')) return fail('A package only adds links to artists that exist.')
    artists.push({ key: artist.key, ...('id' in artist ? { id: artist.id } : {}), ...(create || Object.keys(read.set).length ? { expected: read.expected, set: read.set } : {}) })
  }

  // One Spotify profile is one artist (MAINT-18). Refuse a repeated or already-held profile here, with a message the
  // administrator can act on, before the transaction. The unique index in the database stays the final authority.
  const creating = batch.artists.flatMap((artist) => 'create' in artist && artist.create.spotify_id ? [{ name: artist.create.name.trim(), id: artist.create.spotify_id }] : [])
  const claimed = new Map<string, string>()
  for (const { name, id } of creating) {
    const other = claimed.get(id)
    if (other) return fail(`${name} and ${other} are set to the same Spotify profile. Mark one as “Same as” the other so a single artist is created.`)
    claimed.set(id, name)
  }
  if (creating.length) {
    const { data, error } = await supabase.from('artists').select('artist_name, spotify_id').in('spotify_id', creating.map(({ id }) => id))
    if (error) return fail('Could not check the Spotify profiles. Try again.', 500)
    const held = (data ?? [])[0] as { artist_name: string; spotify_id: string } | undefined
    if (held) return fail(`${claimed.get(held.spotify_id) ?? 'An artist'} is set to a Spotify profile that already belongs to “${held.artist_name}” in Show Tracker. Review the import again and use that artist.`, 409)
  }

  const groups: DirectoryRecord[] = []
  for (const group of batch.groups) {
    if ('id' in group) { groups.push({ key: group.key, id: group.id }); continue }
    const read = readChanges('groups', asCreated(group.create), false)
    if (!read.ok) return fail(`${group.create.name.trim() || 'A new group'}: ${read.error}`)
    groups.push({ key: group.key, set: read.set })
  }

  const artistKeys = new Set(batch.artists.map((a) => a.key))
  const groupKeys = new Set(batch.groups.map((g) => g.key))
  const shows: PreparedBatch['payload']['shows'] = []
  const updates: PreparedBatch['payload']['updates'] = []
  const posters = new Set<string>()
  for (const show of batch.shows) {
    const label = show.title.trim() || show.import_id
    const where = (message: string) => fail(`${label}: ${message}`)
    const venue = venueText.get(show.venue)
    if (!venue) return where('its venue is not part of the import.')
    if (show.group && !groupKeys.has(show.group)) return where('its group is not part of the import.')
    const title = validateTitle(show.title)
    if (!title.isValid) return where(title.error!)
    if (!isRealDate(show.date)) return where('Enter a real calendar date.')
    const date = validateDate(show.date)
    if (!date.isValid) return where(date.error!)
    const time = validateTime(show.time)
    if (!time.isValid) return where(time.error!)
    if (zoneOfShow(show.zone) !== zoneOfShow(venue.zone)) return fail(`${label}: the time zone of ${venue.name} changed. Check the package again.`, 409)
    if (unconfirmed.has(show.venue)) return fail(`${label}: confirm the time zone of ${unconfirmed.get(show.venue)} first. Nothing was imported.`)
    const venueName = validateVenue(venue.name)
    if (!venueName.isValid) return where(venueName.error!)
    const city = validateCity(venue.city)
    if (!city.isValid) return where(city.error!)
    const url = validateUrl(show.ticket_url?.trim() ?? '')
    if (!url.isValid) return where(url.error!)
    const photos = validateUrl(show.photos_url?.trim() ?? '')
    if (!photos.isValid) return where(`Photo link: ${photos.error!}`)
    const provider = showProviderSchema.safeParse(show.ticket_provider ?? '')
    if (!provider.success) return where('Unknown ticketing provider.')
    const notes = validateNotes(show.notes ?? '')
    if (!notes.isValid) return where(notes.error!)
    if (show.poster) posters.add(show.poster)
    const start = showLocalToUTC(show.date, time.sanitizedValue!, venue.zone)
    try {
      shows.push({
        import_id: show.import_id,
        // The database looks for duplicates on this Eastern day, the day of the stored start.
        date: appDay(start.toISOString()),
        zone: venue.zone,
        show: {
          title: title.sanitizedValue!,
          date_time: start.toISOString(),
          time_local: time.sanitizedValue!,
          venue: venueName.sanitizedValue!,
          city: city.sanitizedValue!,
          ticket_url: url.sanitizedValue || null,
          ticket_provider: provider.data || null,
          google_photos_url: photos.sanitizedValue || null,
          notes: notes.sanitizedValue || null,
        },
        venue: show.venue,
        group: show.group,
        poster: show.poster,
        lineup: readLineup(show.lineup, artistKeys),
        sets: show.lineup.flatMap((entry, slot) => (entry.starts ? [{ slot, ...timed(`the set of ${entry.name}`, { ...entry, starts: entry.starts }, start, venue.zone) }] : [])),
        ...readExtras(show, start, venue.zone),
        separate: [...new Set(show.separate)],
      })
    } catch (error) {
      if (error instanceof Refused) return where(error.message)
      throw error
    }
  }

  for (const update of batch.updates) {
    const { patch, expected, poster, match } = update
    const start = new Date(match.date_time)
    const where = (message: string) => fail(`${match.title}: ${message}`)
    if (!isRealDate(update.date) || Number.isNaN(start.getTime())) return where('its date is not valid.')
    const counted = Object.keys(patch).length + update.lineup.length + update.sets.length + update.schedule.length + update.presales.length
    if (!counted && !poster) return where('the update has no changes.')
    if (((patch.ticket_url !== undefined || patch.ticket_provider !== undefined) && (expected.ticket_url === undefined || expected.ticket_provider === undefined))
      || (patch.google_photos_url !== undefined && expected.google_photos_url === undefined) || (poster && expected.poster_url === undefined)) return where('the values seen in the review are missing. Check the package again.')
    for (const field of ['ticket_url', 'google_photos_url'] as const) {
      if (patch[field] === undefined) continue
      const result = validateUrl(patch[field])
      if (!result.isValid || !result.sanitizedValue) return where(result.error ?? 'Enter a valid link.')
      patch[field] = result.sanitizedValue
    }
    if (patch.ticket_provider !== undefined && !showProviderSchema.safeParse(patch.ticket_provider).data) return where('Unknown ticketing provider.')
    if (poster) posters.add(poster)
    try {
      updates.push({
        import_id: update.import_id, id: update.id, match, zone: update.zone, revision: update.revision, expected, set: patch, poster,
        lineup: readLineup(update.lineup, artistKeys).map((entry, index) => ({ ...entry, ...(update.lineup[index].distinct ? { distinct: true } : {}) })),
        sets: [
          ...update.sets.map((set) => ({ entry_id: set.entry_id, item_id: set.item_id, was: set.was, ...timed('a set', set, start, update.zone) })),
          ...update.lineup.flatMap((entry, added) => (entry.starts ? [{ added, ...timed(`the set of ${entry.name}`, { ...entry, starts: entry.starts }, start, update.zone) }] : [])),
        ],
        ...readExtras(update, start, update.zone),
      })
    } catch (error) {
      if (error instanceof Refused) return where(error.message)
      throw error
    }
  }
  const payload = { venues, artists, groups, shows, updates }
  const digest = createHash('sha256').update(JSON.stringify(payload)).digest('hex')
  return { ok: true, batch: { payload, digest, posters: [...posters] } }
}

/**
 * Verifies the Spotify IDs of artists the batch creates, as creating an identity by Spotify ID does elsewhere
 * (/api/artists/identities): an ID Spotify does not know refuses the import; a known one brings Spotify's artwork.
 * Without Spotify credentials the IDs are kept unverified, the same as that route.
 */
export async function verifySpotifyArtists(payload: PreparedBatch['payload'], fetchArtist: typeof getArtist = getArtist, configured = isSpotifyConfigured): Promise<string | null> {
  if (!configured) return null
  for (const artist of payload.artists) {
    if (artist.id || !artist.set?.spotify_id) continue
    const name = String(artist.set.artist_name)
    try {
      const found = await fetchArtist(String(artist.set.spotify_id), AbortSignal.timeout(8000))
      const image = found.images?.[0]?.url
      if (isSpotifyImageUrl(image)) artist.set.image_url = image as string
    } catch (error) {
      const status = (error as { status?: number }).status
      if (status === 404 || status === 400) return `Spotify has no artist with the ID given for ${name}. Review the import again.`
      return `Spotify could not be reached to check ${name}. Try again in a moment, or create ${name} without a Spotify profile. Nothing was imported.`
    }
  }
  return null
}
