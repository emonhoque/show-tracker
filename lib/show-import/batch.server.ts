import 'server-only'
import { createHash } from 'node:crypto'
import type { SupabaseClient } from '@supabase/supabase-js'
import { z } from 'zod'
import { isSpotifyImageUrl, spotifyArtistUrl } from '@/lib/entities'
import { GROUP_TYPES, IMPORT_LIMITS } from '@/lib/show-import/contract'
import { getArtist, isSpotifyConfigured } from '@/lib/spotify'
import { showProviderSchema } from '@/lib/ticket-schemas'
import { showDay, zoneOfShow } from '@/lib/show-calendar'
import { showLocalToUTC } from '@/lib/time'
import { validateCity, validateDate, validateNotes, validateTime, validateTitle, validateUrl, validateVenue } from '@/lib/validation'

// MAINT-17: the server side of an approved batch (DEC-282). The browser's review is not trusted: every value is
// validated and sanitized again with the same rules as Add Show (lib/validation.ts, the ticket provider registry), a
// linked venue's current name and city become the show's text exactly as POST /api/shows does, and the result is the
// payload public.run_show_import receives. The digest identifies the approved batch for idempotency.

const key = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/)
const uuid = z.string().uuid()
const hash = z.string().regex(/^[0-9a-f]{64}$/)
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/)
const updateSchema = z.strictObject({
  import_id: key,
  id: uuid,
  date,
  match: z.strictObject({
    title: z.string().max(300), date_time: z.string().max(64), time_local: z.string().max(25),
    venue: z.string().max(300), city: z.string().max(100), venue_id: uuid.nullable(), series_id: uuid.nullable(),
  }),
  revision: z.number().int().min(0).max(2147483647),
  expected: z.strictObject({
    ticket_url: z.string().max(2048).nullable().optional(), ticket_provider: z.string().max(100).nullable().optional(),
    poster_url: z.string().max(2048).nullable().optional(),
  }),
  patch: z.strictObject({ ticket_url: z.string().max(2048).optional(), ticket_provider: z.string().max(40).optional() }),
  poster: hash.nullable(),
  lineup: z.array(z.strictObject({ artist: key.nullable(), name: z.string().max(300), position: z.enum(['Headliner', 'Support', 'Local']),
    distinct: z.boolean().optional() })).max(IMPORT_LIMITS.lineup),
})

export const batchSchema = z.strictObject({
  venues: z.array(z.union([
    z.strictObject({ key, id: uuid }),
    z.strictObject({ key, create: z.strictObject({ name: z.string().max(300), city: z.string().max(100), address: z.string().max(300).nullable() }) }),
  ])).max(IMPORT_LIMITS.venues),
  artists: z.array(z.union([
    z.strictObject({ key, id: uuid }),
    z.strictObject({ key, create: z.strictObject({ name: z.string().max(300), disambiguation: z.string().max(80).nullable(),
      spotify_id: z.string().regex(/^[A-Za-z0-9]{22}$/).nullable() }) }),
  ])).max(IMPORT_LIMITS.artists),
  groups: z.array(z.union([
    z.strictObject({ key, id: uuid }),
    z.strictObject({ key, create: z.strictObject({ name: z.string().max(200), type: z.enum(GROUP_TYPES), description: z.string().max(2000).nullable() }) }),
  ])).max(IMPORT_LIMITS.groups),
  shows: z.array(z.strictObject({
    import_id: key,
    title: z.string().max(300),
    date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    time: z.string().max(5),
    /** The zone the administrator saw the time in; absent from a page opened before V2.2.5, which always meant Eastern. */
    zone: z.string().max(100).nullable().optional(),
    venue: key,
    group: key.nullable(),
    ticket_url: z.string().max(2048).nullable(),
    ticket_provider: z.string().max(40).nullable(),
    notes: z.string().max(2000).nullable(),
    poster: hash.nullable(),
    lineup: z.array(z.strictObject({ artist: key.nullable(), name: z.string().max(300), position: z.enum(['Headliner', 'Support', 'Local']) })).max(IMPORT_LIMITS.lineup),
    separate: z.array(z.union([uuid, z.string().regex(/^pkg:[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/)])).max(200),
  })).max(IMPORT_LIMITS.shows),
  updates: z.array(updateSchema).min(1).max(IMPORT_LIMITS.shows).optional(),
})
export type BatchRequest = z.infer<typeof batchSchema>

export interface PreparedBatch {
  payload: {
    venues: Array<{ key: string; id: string } | { key: string; create: { name: string; city: string; address: string | null } }>
    artists: Array<{ key: string; id: string } | { key: string; create: { name: string; disambiguation: string | null; spotify_id: string | null; spotify_url: string | null; image_url: string | null } }>
    groups: Array<{ key: string; id: string } | { key: string; create: { name: string; type: string; description: string | null } }>
    shows: Array<{
      import_id: string; date: string
      show: { title: string; date_time: string; time_local: string; venue: string; city: string; ticket_url: string | null; ticket_provider: string | null; notes: string | null }
      venue: string; group: string | null; poster: string | null
      lineup: Array<{ artist: string | null; name: string; position: string }>
      separate: string[]
    }>
    updates?: z.infer<typeof updateSchema>[]
  }
  digest: string
  posters: string[]
}

export type PrepareResult = { ok: true; batch: PreparedBatch } | { ok: false; status: number; error: string }

const isRealDate = (value: string) => {
  const parsed = new Date(value + 'T00:00:00Z')
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value
}

/**
 * Validates, sanitizes and normalizes an approved batch on the administrator's session. Existing venues are read so the
 * shows store their current name and city, as Add Show does; a missing one refuses the batch. Spotify is NOT called
 * here, so the digest of one approved batch is stable between the start of an import and its run.
 */
export async function prepareBatch(supabase: SupabaseClient, input: unknown): Promise<PrepareResult> {
  const parsed = batchSchema.safeParse(input)
  if (!parsed.success) return { ok: false, status: 400, error: 'The import request is not valid.' }
  const batch = parsed.data
  const fail = (error: string, status = 400): PrepareResult => ({ ok: false, status, error })

  const unique = (keys: string[]) => new Set(keys).size === keys.length
  const updates = batch.updates ?? []
  if (batch.shows.length + updates.length < 1 || batch.shows.length + updates.length > IMPORT_LIMITS.shows) {
    return fail('The import has no shows or too many.')
  }
  if (!unique(batch.venues.map((v) => v.key)) || !unique(batch.artists.map((a) => a.key)) || !unique(batch.groups.map((g) => g.key))
    || !unique([...batch.shows, ...updates].map((s) => s.import_id))
    || !unique(updates.map((s) => s.id))) return fail('The import lists something twice.')

  const linked = batch.venues.flatMap((v) => ('id' in v ? [v.id] : []))
  const venueText = new Map<string, { name: string; city: string; zone: string | null }>()
  if (linked.length) {
    const { data, error } = await supabase.from('venues').select('id, name, city, time_zone').in('id', linked)
    if (error) return fail('Could not check the venues. Try again.', 500)
    const found = new Map((data ?? []).map((v) => [v.id as string, v as { name: string; city: string; time_zone: string | null }]))
    for (const venue of batch.venues) {
      if (!('id' in venue)) continue
      const row = found.get(venue.id)
      if (!row) return fail('A venue chosen for this import no longer exists. Review the import again.', 409)
      venueText.set(venue.key, { name: row.name, city: row.city, zone: row.time_zone ?? null })
    }
  }

  const venues: PreparedBatch['payload']['venues'] = []
  for (const venue of batch.venues) {
    if ('id' in venue) { venues.push({ key: venue.key, id: venue.id }); continue }
    const name = venue.create.name.trim()
    const city = venue.create.city.trim()
    const address = venue.create.address?.trim() || null
    if (!name || name.length > 200 || !city || city.length > 100 || (address && address.length > 200)) return fail(`The new venue "${name}" is not valid.`)
    venues.push({ key: venue.key, create: { name, city, address } })
    venueText.set(venue.key, { name, city, zone: null })
  }

  const artists: PreparedBatch['payload']['artists'] = []
  for (const artist of batch.artists) {
    if ('id' in artist) { artists.push({ key: artist.key, id: artist.id }); continue }
    const name = artist.create.name.trim()
    if (!name || name.length > 200) return fail('Every new artist needs a name of 1 to 200 characters.')
    artists.push({ key: artist.key, create: { name, disambiguation: artist.create.disambiguation?.trim() || null,
      spotify_id: artist.create.spotify_id, spotify_url: artist.create.spotify_id ? spotifyArtistUrl(artist.create.spotify_id) : null, image_url: null } })
  }

  // One Spotify profile is one artist (MAINT-18). Refuse a repeated or already-held profile here, with a message the
  // administrator can act on, before the transaction. The unique index in the database stays the final authority.
  const creating = artists.flatMap((artist) => 'create' in artist && artist.create.spotify_id ? [{ name: artist.create.name, id: artist.create.spotify_id }] : [])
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

  const groups: PreparedBatch['payload']['groups'] = []
  for (const group of batch.groups) {
    if ('id' in group) { groups.push({ key: group.key, id: group.id }); continue }
    const name = group.create.name.trim()
    if (!name || name.length > 120) return fail('Every new group needs a name of 1 to 120 characters.')
    groups.push({ key: group.key, create: { name, type: group.create.type, description: group.create.description?.trim() || null } })
  }

  const artistKeys = new Set(batch.artists.map((a) => a.key))
  const groupKeys = new Set(batch.groups.map((g) => g.key))
  const shows: PreparedBatch['payload']['shows'] = []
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
    const venueName = validateVenue(venue.name)
    if (!venueName.isValid) return where(venueName.error!)
    const city = validateCity(venue.city)
    if (!city.isValid) return where(city.error!)
    const url = validateUrl(show.ticket_url?.trim() ?? '')
    if (!url.isValid) return where(url.error!)
    const provider = showProviderSchema.safeParse(show.ticket_provider ?? '')
    if (!provider.success) return where('Unknown ticketing provider.')
    const notes = validateNotes(show.notes ?? '')
    if (!notes.isValid) return where(notes.error!)
    const lineup = []
    for (const entry of show.lineup) {
      const name = entry.name.trim()
      if (!name || name.length > 200) return where('every artist needs a name of 1 to 200 characters.')
      if (entry.artist && !artistKeys.has(entry.artist)) return where('an artist is not part of the import.')
      lineup.push({ artist: entry.artist, name, position: entry.position })
    }
    if (show.poster) posters.add(show.poster)
    const start = showLocalToUTC(show.date, time.sanitizedValue!, venue.zone).toISOString()
    shows.push({
      import_id: show.import_id,
      // The database looks for duplicates on this Eastern day, the day of the stored start.
      date: showDay(start),
      show: {
        title: title.sanitizedValue!,
        date_time: start,
        time_local: time.sanitizedValue!,
        venue: venueName.sanitizedValue!,
        city: city.sanitizedValue!,
        ticket_url: url.sanitizedValue || null,
        ticket_provider: provider.data || null,
        notes: notes.sanitizedValue || null,
      },
      venue: show.venue,
      group: show.group,
      poster: show.poster,
      lineup,
      separate: [...new Set(show.separate)],
    })
  }

  for (const update of updates) {
    if (!isRealDate(update.date) || !Number.isFinite(Date.parse(update.match.date_time))) return fail('An update has an invalid show date.')
    const { patch, expected, lineup, poster } = update
    if (Object.keys(patch).length === 0 && !poster && !lineup.length) return fail('An update has no changes.')
    if ((Object.keys(patch).length && (expected.ticket_url === undefined || expected.ticket_provider === undefined))
      || (poster && expected.poster_url === undefined)) return fail('An update needs its original values. Check the package again.')
    if (patch.ticket_url !== undefined) {
      const result = validateUrl(patch.ticket_url)
      if (!result.isValid || !result.sanitizedValue) return fail(result.error ?? 'Enter a ticket URL.')
      patch.ticket_url = result.sanitizedValue
    }
    if (patch.ticket_provider !== undefined && !showProviderSchema.safeParse(patch.ticket_provider).data) {
      return fail('Unknown ticketing provider.')
    }
    for (const entry of lineup) {
      entry.name = entry.name.trim()
      if (!entry.name || entry.name.length > 200 || (entry.artist && !artistKeys.has(entry.artist))) {
        return fail('An update names an invalid lineup entry.')
      }
    }
    if (poster) posters.add(poster)
  }
  const payload = { venues, artists, groups, shows, ...(updates.length ? { updates } : {}) }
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
    if (!('create' in artist) || !artist.create.spotify_id) continue
    try {
      const found = await fetchArtist(artist.create.spotify_id, AbortSignal.timeout(8000))
      const image = found.images?.[0]?.url
      artist.create.image_url = isSpotifyImageUrl(image) ? image : null
    } catch (error) {
      const status = (error as { status?: number }).status
      if (status === 404 || status === 400) return `Spotify has no artist with the ID given for ${artist.create.name}. Review the import again.`
      return 'Spotify could not be reached to check an artist. Try again.'
    }
  }
  return null
}
