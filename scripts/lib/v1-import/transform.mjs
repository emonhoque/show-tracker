// Deterministic V1 -> V2 transformation. Pure: rows in, rows out, no I/O, no clock, no randomness.
// The same snapshot and manifests always produce the same rows, identifiers and report.
//
// Rules reproduced from the approved migrations (never from guesses):
//   venues     MIG-030  group by trimmed, whitespace-collapsed, case-folded venue AND city; placeholders excluded;
//                       named after the most recent show; spelling variants are not merged.
//   lineups    MIG-029  one show_lineup row per usable lineup entry, slot = array index; a lineup entry links only by
//                       an exact Spotify id; a Spotify id with no identity gets an untracked identity; entries without
//                       a Spotify id stay unresolved; nothing is matched by name.
// Owner decisions applied (DEC-358, DEC-360): V1 awards are not imported; ownership text stays text (legacy_user_name).
import { derivedId } from './ids.mjs'

export const TARGET_LOAD_ORDER = [
  'venues', 'artists', 'shows', 'show_lineup', 'releases', 'secret_badge_definitions',
  'rsvps', 'show_costs', 'merch_items', 'merch_item_images', 'user_artists',
  'discord_user_mapping', 'discord_rsvps', 'discord_artist_follows', 'discord_release_posts', 'discord_annual_posts',
  'presale_guild_settings', 'presale_reminders', 'presale_reminder_subscribers',
]

const PLACEHOLDER_VENUES = new Set(['tba', 'tbd', 'tbc', 'unknown', 'secret location', 'secret', 'various', 'various venues', 'n/a', 'na', 'none', '-', '?'])
const SPOTIFY_ID = /^[A-Za-z0-9]{22}$/
const BLOB_HOST = 'dorosdstv5ifoevu'
const TRUSTED_IMAGE = (u) => typeof u === 'string' && u.length <= 2048 &&
  (/^https:\/\/i\.scdn\.co\/[^\s]*$/i.test(u) || new RegExp(`^https://${BLOB_HOST}\\.public\\.blob\\.vercel-storage\\.com/[^\\s]*$`, 'i').test(u))
const BILLINGS = new Set(['Headliner', 'Support', 'Local'])

/** The venue group key of a show (MIG-030), or null when the show gets no venue identity. */
export function venueGroupKey(s) {
  if (pgBtrim(s.venue ?? '').length === 0 || pgBtrim(s.city ?? '').length === 0) return null
  const venueText = collapse(pgBtrim(s.venue ?? ''))
  if (PLACEHOLDER_VENUES.has(venueText.toLowerCase())) return null
  return `${venueText.toLowerCase()}\n${collapse(pgBtrim(s.city ?? '')).toLowerCase()}`
}

/** Normalised billed name used to decide that two entries of one lineup repeat a name. */
export function billedNameKey(n) {
  return String(n).normalize('NFC').replace(/[\s\u00a0\u2000-\u200a\u3000\ufeff]+/g, ' ').trim().replace(/[A-Z]/g, (c) => c.toLowerCase())
}

// PostgreSQL btrim() trims spaces only; the venue rule then collapses ASCII whitespace runs (regexp \s in the C class).
const pgBtrim = (s) => s.replace(/^ +| +$/g, '')
const collapse = (s) => s.replace(/[ \t\n\r\f\v]+/g, ' ')
const left = (s, n) => Array.from(s).slice(0, n).join('')

// JSON value -> the text PostgreSQL's ->> would give (strings unquoted, numbers and booleans as text, objects as JSON).
const jsonText = (v) => (v === null || v === undefined ? null : typeof v === 'string' ? v : typeof v === 'object' ? JSON.stringify(v) : String(v))

// "2026-01-05 20:00:00.123456+00" -> microseconds since the epoch (BigInt), for ordering without a JS Date round trip.
export function tsMicros(s) {
  const m = /^(\d{4})-(\d\d)-(\d\d) (\d\d):(\d\d):(\d\d)(?:\.(\d+))?([+-])(\d\d)(?::?(\d\d))?$/.exec(s)
  if (!m) throw new Error('timestamp is not in the dump format')
  const frac = (m[7] ?? '').padEnd(6, '0').slice(0, 6)
  const ms = Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6])
  const offset = (+m[9] * 60 + +(m[10] ?? 0)) * 60_000 * (m[8] === '-' ? -1 : 1)
  return (BigInt(ms - offset) * 1000n) + BigInt(frac)
}

const byMicrosDescThen = (get, tie) => (a, b) => {
  const x = tsMicros(get(a)), y = tsMicros(get(b))
  if (x !== y) return x > y ? -1 : 1
  return tie(a, b)
}
const strCmp = (a, b) => (a < b ? -1 : a > b ? 1 : 0)

/**
 * @param {Record<string, object[]>} source typed rows by V1 table (from loadSnapshot)
 * @param {{ artistDecisions?: object, venueDecisions?: object }} manifests validated manifests (see manifests.mjs)
 */
export function transform(source, manifests = {}) {
  const report = { warnings: [], errors: [], decisionsApplied: [], reviewItems: [] }
  const warn = (rule, detail = {}) => report.warnings.push({ rule, ...detail })
  const err = (rule, detail = {}) => report.errors.push({ rule, ...detail })

  const target = Object.fromEntries(TARGET_LOAD_ORDER.map((t) => [t, []]))

  // ---- artists (tracked) ----------------------------------------------------------------------------------------
  const trackedBySpotify = new Map()
  for (const a of source.artists) {
    target.artists.push({
      id: a.id, artist_name: a.artist_name, spotify_id: a.spotify_id, spotify_url: a.spotify_url, image_url: a.image_url,
      genres: a.genres, popularity: a.popularity, followers_count: a.followers_count, last_checked: a.last_checked,
      created_at: a.created_at, created_by: a.created_by, is_active: a.is_active,
    })
    if (a.spotify_id) trackedBySpotify.set(a.spotify_id, a)
  }
  const artistIds = new Set(source.artists.map((a) => a.id))

  // ---- venues (MIG-030) -------------------------------------------------------------------------------------------
  const venueByShow = new Map()
  const groups = new Map()
  let placeholderShows = 0, emptyVenueShows = 0
  for (const s of source.shows) {
    const venueText = collapse(pgBtrim(s.venue ?? ''))
    const cityText = collapse(pgBtrim(s.city ?? ''))
    if (pgBtrim(s.venue ?? '').length === 0 || pgBtrim(s.city ?? '').length === 0) { emptyVenueShows++; continue }
    if (PLACEHOLDER_VENUES.has(venueText.toLowerCase())) { placeholderShows++; continue }
    const key = `${venueText.toLowerCase()}\n${cityText.toLowerCase()}`
    const g = groups.get(key) ?? { key, shows: [] }
    g.shows.push({ show: s, venueText, cityText })
    groups.set(key, g)
  }
  // Optional owner-approved consolidation of group keys (cross-city or spelling variants): never inferred.
  const venueMerge = new Map() // group key -> surviving group key
  for (const d of manifests.venueDecisions?.applied ?? []) {
    if (d.kind === 'merge_groups') for (const k of d.merge) venueMerge.set(k, d.into)
  }
  for (const [from, into] of venueMerge) {
    const src = groups.get(from), dst = groups.get(into)
    if (!src || !dst) { err('venue_decision_unknown_group', { from_exists: !!src, into_exists: !!dst }); continue }
    dst.shows.push(...src.shows); groups.delete(from)
    report.decisionsApplied.push({ kind: 'venue_merge' })
  }
  for (const g of [...groups.values()].sort((a, b) => strCmp(a.key, b.key))) {
    g.shows.sort(byMicrosDescThen((x) => x.show.date_time, (a, b) => strCmp(a.show.id, b.show.id)))
    const head = g.shows[0]
    const id = derivedId('venue', g.key)
    target.venues.push({ id, name: left(head.venueText, 200), city: left(head.cityText, 100), address: null, image_url: null })
    for (const x of g.shows) venueByShow.set(x.show.id, id)
  }
  if (placeholderShows || emptyVenueShows) warn('shows_without_venue_identity', { placeholder: placeholderShows, empty: emptyVenueShows })

  // ---- lineups (MIG-029) -----------------------------------------------------------------------------------------
  const entries = [] // every lineup element, usable or not
  for (const s of source.shows) {
    const arr = Array.isArray(s.show_artists) ? s.show_artists : []
    arr.forEach((elem, slot) => {
      const isObj = elem !== null && typeof elem === 'object' && !Array.isArray(elem)
      const billed = isObj ? (() => { const t = jsonText(elem.artist); const b = t === null ? '' : pgBtrim(t); return b === '' ? null : b })() : null
      const position = isObj && BILLINGS.has(jsonText(elem.position)) ? jsonText(elem.position) : null
      const sp = isObj ? (() => { const t = jsonText(elem.spotify_id); const b = t === null ? '' : pgBtrim(t); return b === '' ? null : b })() : null
      entries.push({ show: s, slot, elem, isObj, billed, position, spotifyId: sp })
    })
  }
  const usable = entries.filter((e) => e.billed !== null)
  const skipped = entries.length - usable.length
  if (skipped) warn('lineup_entries_without_billed_name', { entries: skipped })
  if (usable.some((e) => e.slot > 199)) err('lineup_slot_out_of_range')
  if (entries.some((e) => e.isObj && 'artist_id' in e.elem)) warn('source_lineup_already_has_artist_id')

  // Artist identity decisions (explicit manifest only).
  const decisionByEntry = new Map()
  for (const d of manifests.artistDecisions?.applied ?? []) decisionByEntry.set(`${d.show_id}\n${d.slot}`, d)

  // Spotify ids that need an identity: one untracked identity each, named after the most recent billing.
  const bySpotify = new Map()
  for (const e of usable) {
    if (e.spotifyId && SPOTIFY_ID.test(e.spotifyId)) {
      const list = bySpotify.get(e.spotifyId) ?? []
      list.push(e); bySpotify.set(e.spotifyId, list)
    }
  }
  const createdIdentity = new Map() // spotify id -> artist id
  let created = 0
  for (const [spotifyId, list] of [...bySpotify].sort((a, b) => strCmp(a[0], b[0]))) {
    if (trackedBySpotify.has(spotifyId)) continue
    const best = [...list].sort(byMicrosDescThen((e) => e.show.date_time, (a, b) => a.slot - b.slot))[0]
    const earliest = [...list].sort((a, b) => Number(tsMicros(a.show.created_at ?? a.show.date_time) - tsMicros(b.show.created_at ?? b.show.date_time)))[0]
    const id = derivedId('artist', 'spotify', spotifyId)
    const image = typeof best.elem.image_url === 'string' && TRUSTED_IMAGE(best.elem.image_url) ? best.elem.image_url : null
    target.artists.push({
      id, artist_name: left(best.billed, 200), spotify_id: spotifyId,
      spotify_url: `https://open.spotify.com/artist/${spotifyId}`, image_url: image,
      genres: null, popularity: null, followers_count: null, last_checked: null,
      created_at: earliest.show.created_at ?? earliest.show.date_time, created_by: null, is_active: false,
    })
    createdIdentity.set(spotifyId, id); created++
  }

  const manualIdentities = new Map() // decision id -> artist id
  for (const d of manifests.artistDecisions?.applied ?? []) {
    if (d.kind !== 'create_manual_identity') continue
    const id = derivedId('artist', 'manual', d.id)
    manualIdentities.set(d.id, id)
    const show = source.shows.find((s) => s.id === d.show_id)
    target.artists.push({
      id, artist_name: left(d.artist_name, 200), spotify_id: null, spotify_url: null, image_url: null, genres: null,
      popularity: null, followers_count: null, last_checked: null, created_at: show?.created_at ?? show?.date_time ?? null,
      created_by: null, is_active: false, disambiguation: d.disambiguation ?? null,
    })
  }

  const artistIdForSpotify = (sp) => trackedBySpotify.get(sp)?.id ?? createdIdentity.get(sp) ?? null
  const entryArtist = new Map() // "show\nslot" -> artist id
  const lineupRows = []
  let linkedBySpotify = 0, linkedByDecision = 0, unresolved = 0, withoutSpotifyId = 0, malformedSpotifyId = 0
  for (const e of usable) {
    const k = `${e.show.id}\n${e.slot}`
    let artistId = null
    const d = decisionByEntry.get(k)
    if (d) {
      if (d.billed_name !== e.billed) { err('artist_decision_billed_name_mismatch', { kind: d.kind }); continue }
      // Defence in depth (the manifest check refuses this too): a decision never replaces an exact Spotify identity.
      if (e.spotifyId && SPOTIFY_ID.test(e.spotifyId)) { err('artist_decision_on_identified_entry', { kind: d.kind }); continue }
      if (d.kind === 'link_entry') {
        artistId = artistIdForSpotify(d.spotify_id)
        if (!artistId) err('artist_decision_target_not_found', { kind: d.kind })
        else linkedByDecision++
      } else if (d.kind === 'create_manual_identity') {
        artistId = manualIdentities.get(d.id); linkedByDecision++
      } // keep_unresolved: artistId stays null
      if (d) report.decisionsApplied.push({ kind: d.kind, id: d.id })
    } else if (e.spotifyId && SPOTIFY_ID.test(e.spotifyId)) {
      artistId = artistIdForSpotify(e.spotifyId); linkedBySpotify++
    }
    if (!artistId) {
      unresolved++
      if (!e.spotifyId) withoutSpotifyId++
      else if (!SPOTIFY_ID.test(e.spotifyId)) malformedSpotifyId++
    }
    entryArtist.set(k, artistId)
    if (e.billed.length > 500) err('lineup_billed_name_too_long')
    lineupRows.push({
      id: derivedId('show_lineup', e.show.id, String(e.slot)), show_id: e.show.id, slot: e.slot, billed_name: e.billed,
      billing: e.position, artist_id: artistId, added_revision: 0,
    })
  }
  lineupRows.sort((a, b) => strCmp(a.show_id, b.show_id) || a.slot - b.slot)
  target.show_lineup = lineupRows

  // Review items for the owner: B-91 candidates, repeated names, entries without a Spotify id. Counts only here; the
  // private detail is produced by reviewItemsDetail() for the private folder.
  const keyOf = billedNameKey
  const looseKey = (n) => keyOf(n).replace(/[^\p{L}\p{N}]+/gu, '')
  const withId = new Map()
  for (const e of usable) if (e.spotifyId && SPOTIFY_ID.test(e.spotifyId)) {
    const k = looseKey(e.billed)
    const s = withId.get(k) ?? new Set(); s.add(e.spotifyId); withId.set(k, s)
  }
  const b91 = new Set()
  for (const e of usable) {
    if (entryArtist.get(`${e.show.id}\n${e.slot}`)) continue
    if (decisionByEntry.has(`${e.show.id}\n${e.slot}`)) continue
    if (withId.has(looseKey(e.billed))) b91.add(`${e.show.id}\n${e.slot}`)
  }
  const repeatedNameShows = []
  const perShow = new Map()
  for (const e of usable) { const l = perShow.get(e.show.id) ?? []; l.push(e); perShow.set(e.show.id, l) }
  for (const [showId, list] of perShow) {
    const seen = new Map()
    for (const e of list) seen.set(keyOf(e.billed), (seen.get(keyOf(e.billed)) ?? 0) + 1)
    for (const [n, c] of seen) if (c > 1) repeatedNameShows.push({ showId, key: n, count: c })
  }
  const repeatedDecided = new Set((manifests.artistDecisions?.applied ?? []).filter((d) => d.kind === 'acknowledge_repeated_name').map((d) => `${d.show_id}\n${keyOf(d.billed_name)}`))
  report.reviewItems.push(
    { rule: 'b91_candidates_pending_owner_review', count: b91.size },
    { rule: 'repeated_billed_name_pending_owner_review', count: repeatedNameShows.filter((r) => !repeatedDecided.has(`${r.showId}\n${r.key}`)).length },
  )
  // Discord snowflakes read through a lossy (double-precision) path end in zeros. They are carried exactly as stored and
  // NEVER reconstructed or guessed; this only counts them so the owner knows which mappings cannot be trusted as-is.
  const suspectRounded = (id) => typeof id === 'string' && /^[0-9]{17,20}$/.test(id) && /000$/.test(id)
  const roundedIds = new Set([...source.discord_user_mapping.map((m) => m.discord_user_id), ...source.discord_rsvps.map((r) => r.discord_user_id)].filter(suspectRounded))
  report.reviewItems.push({ rule: 'discord_ids_suspected_rounded_carried_as_is', count: roundedIds.size })
  report.privateDetail = { b91: [...b91], repeatedNameShows }

  // ---- shows ---------------------------------------------------------------------------------------------------------
  let before2000 = 0
  for (const s of [...source.shows].sort((a, b) => Number(tsMicros(a.date_time) - tsMicros(b.date_time)) || strCmp(a.id, b.id))) {
    if (Number(s.date_time.slice(0, 4)) < 2000) before2000++
    const arr = Array.isArray(s.show_artists) ? s.show_artists : []
    const json = arr.map((elem, slot) => {
      const a = entryArtist.get(`${s.id}\n${slot}`)
      return a ? { ...elem, artist_id: a } : elem
    })
    target.shows.push({
      id: s.id, title: s.title, date_time: s.date_time, venue: s.venue, ticket_url: s.ticket_url, notes: s.notes,
      created_at: s.created_at, time_local: s.time_local, city: s.city, spotify_url: s.spotify_url,
      apple_music_url: s.apple_music_url, google_photos_url: s.google_photos_url, poster_url: s.poster_url,
      show_artists: s.show_artists === null ? null : Array.isArray(s.show_artists) ? json : s.show_artists,
      ticket_provider: null, series_id: null, venue_id: venueByShow.get(s.id) ?? null,
    })
  }
  if (before2000) warn('shows_before_year_2000', { shows: before2000 })

  // ---- ownership-bearing tables: V1 text owner -> legacy_user_name, user_id stays NULL (never guessed) ------------
  const showIds = new Set(source.shows.map((s) => s.id))
  for (const r of source.rsvps) {
    target.rsvps.push({ id: derivedId('rsvp', r.show_id, r.name), show_id: r.show_id, name: r.name, status: r.status, updated_at: r.updated_at, user_id: null })
  }
  for (const c of source.show_costs) {
    target.show_costs.push({
      id: c.id, show_id: c.show_id, legacy_user_name: c.user_id, user_id: null, category: c.category, amount_minor: c.amount_minor,
      currency: c.currency, note: c.note, created_at: c.created_at, updated_at: c.updated_at,
    })
  }
  for (const m of source.merch_items) {
    target.merch_items.push({
      id: m.id, legacy_user_name: m.user_id, user_id: null, artist_name: m.artist_name, artist_id: m.artist_id, show_id: m.show_id,
      name: m.name, category: m.category, variant: m.variant, quantity: m.quantity, condition: m.condition,
      purchase_date: m.purchase_date, purchase_price_minor: m.purchase_price_minor, currency: m.currency,
      purchase_source: m.purchase_source, is_signed: m.is_signed, is_limited_edition: m.is_limited_edition,
      is_custom: m.is_custom, notes: m.notes, created_at: m.created_at, updated_at: m.updated_at,
    })
  }
  for (const i of source.merch_item_images) target.merch_item_images.push({ ...i })
  for (const u of source.user_artists) {
    target.user_artists.push({ id: derivedId('user_artist', u.user_id, u.artist_id), legacy_user_name: u.user_id, user_id: null, artist_id: u.artist_id, added_at: u.added_at })
  }

  // ---- achievements: definitions only. user_badges is not imported (DEC-358); recomputed on a verified claim. -------
  for (const d of source.secret_badge_definitions) target.secret_badge_definitions.push({ ...d })

  // ---- releases and Discord: carried without transformation (G-07b) ------------------------------------------------
  for (const r of source.releases) target.releases.push({ ...r })
  for (const t of ['discord_user_mapping', 'discord_rsvps', 'discord_artist_follows', 'discord_release_posts', 'discord_annual_posts',
    'presale_guild_settings', 'presale_reminders', 'presale_reminder_subscribers']) {
    for (const r of source[t]) target[t].push({ ...r })
  }

  // ---- referential and consistency checks on the source (stop before any write) ---------------------------------------
  const releaseIds = new Set(source.releases.map((r) => r.id))
  const remindersIds = new Set(source.presale_reminders.map((r) => r.id))
  const merchIds = new Set(source.merch_items.map((m) => m.id))
  const mapIds = new Set(source.discord_user_mapping.map((m) => m.discord_user_id))
  const orphan = (rule, n) => { if (n) err('orphan_' + rule, { rows: n }) }
  orphan('rsvps_show', source.rsvps.filter((r) => !showIds.has(r.show_id)).length)
  orphan('show_costs_show', source.show_costs.filter((r) => !showIds.has(r.show_id)).length)
  orphan('merch_show', source.merch_items.filter((r) => r.show_id && !showIds.has(r.show_id)).length)
  orphan('merch_artist', source.merch_items.filter((r) => r.artist_id && !artistIds.has(r.artist_id)).length)
  orphan('merch_images', source.merch_item_images.filter((r) => !merchIds.has(r.merch_item_id)).length)
  orphan('releases_artist', source.releases.filter((r) => r.artist_id && !artistIds.has(r.artist_id)).length)
  orphan('follows_artist', source.discord_artist_follows.filter((r) => !artistIds.has(r.artist_id)).length)
  orphan('release_posts_release', source.discord_release_posts.filter((r) => r.release_id && !releaseIds.has(r.release_id)).length)
  orphan('discord_rsvps_show', source.discord_rsvps.filter((r) => !showIds.has(r.show_id)).length)
  orphan('discord_rsvps_mapping', source.discord_rsvps.filter((r) => !mapIds.has(r.discord_user_id)).length)
  orphan('presale_subscribers', source.presale_reminder_subscribers.filter((r) => !remindersIds.has(r.reminder_id)).length)
  orphan('user_artists_artist', source.user_artists.filter((r) => !artistIds.has(r.artist_id)).length)

  // Constraints the target enforces on insert even though some are NOT VALID (checked here so the dry run says why).
  const v = (rule, n) => { if (n) err('target_constraint_' + rule, { rows: n }) }
  v('artists_spotify_id_format', target.artists.filter((a) => a.spotify_id !== null && !SPOTIFY_ID.test(a.spotify_id)).length)
  v('artists_spotify_url_format', target.artists.filter((a) => a.spotify_url !== null && !/^https:\/\/open\.spotify\.com\/artist\/[A-Za-z0-9]{22}$/.test(a.spotify_url)).length)
  v('artists_image_url_trusted', target.artists.filter((a) => a.image_url !== null && !TRUSTED_IMAGE(a.image_url)).length)
  v('artists_name_length', target.artists.filter((a) => { const n = pgBtrim(a.artist_name).length; return n < 1 || Array.from(a.artist_name).length > 200 }).length)
  v('venues_length', target.venues.filter((x) => x.name.length === 0 || x.city.length === 0).length)
  v('show_costs_amount', target.show_costs.filter((c) => !(c.amount_minor > 0)).length)
  v('merch_quantity', target.merch_items.filter((m) => !(m.quantity > 0)).length)
  const uniq = (rule, list, f) => { const s = new Set(); let d = 0; for (const x of list) { const k = f(x); if (s.has(k)) d++; s.add(k) } if (d) err('duplicate_' + rule, { rows: d }) }
  uniq('artist_spotify_id', target.artists.filter((a) => a.spotify_id), (a) => a.spotify_id)
  uniq('rsvp_show_name', target.rsvps, (r) => `${r.show_id}\n${r.name}`)
  uniq('release_spotify_id', target.releases, (r) => r.spotify_id)

  const counts = Object.fromEntries(TARGET_LOAD_ORDER.map((t) => [t, target[t].length]))
  report.summary = {
    sourceArtists: source.artists.length,
    counts,
    lineup: { entries: entries.length, usable: usable.length, skippedWithoutBilledName: skipped, linkedBySpotifyId: linkedBySpotify, linkedByDecision, unresolved, unresolvedWithoutSpotifyId: withoutSpotifyId, unresolvedMalformedSpotifyId: malformedSpotifyId, identitiesCreatedInactive: created },
    venues: { created: target.venues.length, showsLinked: venueByShow.size, showsWithoutVenueIdentity: source.shows.length - venueByShow.size },
    excluded: { user_badges: source.user_badges.length },
  }
  return { target, report }
}
