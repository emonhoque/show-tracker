// ---------------------------------------------------------------------------
// Badge system -- single source of truth for definitions, evaluation,
// and persistence.  Badge images will live in Vercel Blob at the path
//   {NEXT_PUBLIC_BADGE_IMAGE_BASE}/{badge_key}.png
// Until images are uploaded the UI renders a fallback icon.
//
// Badges have a "scope": either "lifetime" (computed across all time)
// or "year" (computed per calendar year). Year-scoped badges can be
// unlocked once per year; lifetime badges once ever.
//
// Calendar rules (B-42): every attendance year, month and weekday is read in
// America/New_York (lib/show-calendar.ts), never in UTC or the server's time
// zone. Attendance is a past show with a Going RSVP (lib/attendance.ts).
//
// Permanence (B-47): evaluation only inserts. Removing attendance, correcting a
// calendar rule, a lineup edit or toggling repeatedly never revokes, moves or
// duplicates a badge. The one exception (MAINT-09) is the member's own artist
// selection: saving it removes the attendance artist badges that only the old
// selection supported, in the same transaction (public.save_attendance_selection).
// This module computes which; it never deletes.
//
// Privilege (E3, DEC-137): evaluation reads attendance and merch across members and writes user_badges, which members
// cannot insert into (badges are earned, never claimed), so it keeps the secret-key client. The client is created
// lazily inside this module and never exported; every entry point is reached only after the caller verified the
// session (the member's own id) or an administrator (backfill).
// ---------------------------------------------------------------------------

import { createSupabaseAdminClient } from '@/lib/supabase/admin'
import { artistsAtShow, entriesSeen, type AttendedArtist, type Selections } from '@/lib/artist-attendance'
import { idChunks, readAll, readLineups, lineupsByShow, readSelections, logStatisticsError } from '@/lib/statistics-read'
import { showMonth, showWeekday, showYear } from '@/lib/show-calendar'

let badgeClient: ReturnType<typeof createSupabaseAdminClient> | null = null
const db = () => (badgeClient ??= createSupabaseAdminClient())

export * from '@/lib/badge-definitions'
import {
  BADGE_MAP,
  LIFETIME_BADGES,
  YEAR_BADGES,
  secretBadgeDisplay,
  type BadgeWithStatus,
  type UnlockedBadge,
} from '@/lib/badge-definitions'

// ---------------------------------------------------------------------------
// 4. Data fetching helpers
// ---------------------------------------------------------------------------

interface AttendedShow {
  id: string
  date_time: string
  time_local: string
  venue: string
  city: string
  artists: Array<AttendedArtist & { spotify_id: string | null; image_url?: string }>
}

interface CoAttendance {
  show_id: string
  user_id: string
}

/**
 * Fetch all attended shows: past (stored start before `now`) with the user's Going RSVP.
 */
async function fetchAttendedShowRows(userId: string, now: Date) {
  const shows = await readAll<Omit<AttendedShow, 'artists'>>((from, to) => db().from('shows')
    .select('id, date_time, time_local, venue, city, rsvps!inner(status)', { count: 'exact' })
    .eq('rsvps.user_id', userId).eq('rsvps.status', 'going').lt('date_time', now.toISOString())
    .order('date_time').order('id').range(from, to), (row) => row.id)
  return shows
}

/**
 * The attended shows with their artists, as a function of the member's artist selections, so one read answers both
 * "what is eligible now" and "what would be eligible after this change".
 */
async function fetchAttendance(userId: string, now: Date = new Date()): Promise<(selections: Selections) => AttendedShow[]> {
  const shows = await fetchAttendedShowRows(userId, now)
  const lineup = await readLineups(db(), shows.map((show) => show.id))
  const byShow = lineupsByShow(lineup)
  const identities = new Map<string, { id: string; spotify_id: string | null; image_url: string | null }>()
  for (const ids of idChunks([...new Set(lineup.flatMap((row) => row.artist_id ? [row.artist_id] : []))])) {
    const rows = await readAll<{ id: string; spotify_id: string | null; image_url: string | null }>((from, to) => db()
      .from('artists').select('id, spotify_id, image_url', { count: 'exact' }).in('id', ids).order('id').range(from, to), (row) => row.id)
    for (const row of rows) identities.set(row.id, row)
    if (rows.length !== ids.length) throw new Error('Incomplete artist identities')
  }
  return (selections) => shows.map((show) => ({
    ...show,
    artists: artistsAtShow(entriesSeen(byShow.get(show.id) ?? [], selections.get(show.id))).map((artist) => {
      const identity = artist.artistId ? identities.get(artist.artistId) : undefined
      return { ...artist, spotify_id: identity?.spotify_id ?? null, image_url: identity?.image_url ?? undefined }
    }),
  }))
}

/** Read before any badge inputs. PostgreSQL validates it under the writer lock. */
export async function readBadgeInputEpoch(): Promise<string> {
  const { data, error } = await db().rpc('read_badge_input_epoch')
  if (error || typeof data !== 'string') throw new Error('Could not read badge eligibility version', { cause: error })
  return data
}

async function fetchCoAttendance(showIds: string[]): Promise<CoAttendance[]> {
  if (showIds.length === 0) return []
  const rows: CoAttendance[] = []
  for (const ids of idChunks(showIds)) {
    rows.push(...await readAll<CoAttendance & { id: string }>((from, to) => db().from('rsvps')
      .select('id, show_id, user_id', { count: 'exact' }).in('show_id', ids).eq('status', 'going')
      .not('user_id', 'is', null).order('id').range(from, to), (row) => row.id))
  }
  return rows
}

// ---------------------------------------------------------------------------
// Merch data for badge evaluation
// ---------------------------------------------------------------------------

interface MerchForBadges {
  id: string
  artist_name: string
  artist_spotify_id: string | null
  artist_image_url: string | null
  category: string
  is_signed: boolean
  is_limited_edition: boolean
  is_custom: boolean
  purchase_price_minor: number | null
  purchase_date: string | null
  show_id: string | null
}

async function fetchMerchItems(userId: string): Promise<MerchForBadges[]> {
  const data = await readAll<Record<string, unknown> & { id: string }>((from, to) => db()
    .from('merch_items')
    .select('id, artist_name, category, is_signed, is_limited_edition, is_custom, purchase_price_minor, purchase_date, show_id, artists(spotify_id, image_url)', { count: 'exact' })
    .eq('user_id', userId).order('id').range(from, to), (row) => row.id)

  return (data as Record<string, unknown>[]).map((row) => {
    const artist = row.artists as { spotify_id: string; image_url: string | null } | null
    return {
      id: row.id as string,
      artist_name: row.artist_name as string,
      artist_spotify_id: artist?.spotify_id ?? null,
      artist_image_url: artist?.image_url ?? null,
      category: row.category as string,
      is_signed: row.is_signed as boolean,
      is_limited_edition: row.is_limited_edition as boolean,
      is_custom: row.is_custom as boolean,
      purchase_price_minor: row.purchase_price_minor as number | null,
      purchase_date: row.purchase_date as string | null,
      show_id: row.show_id as string | null,
    }
  })
}

/**
 * Fetch all unlocked badges for a user, keyed by "badge_key|scope_year"
 */
async function fetchUnlockedBadges(
  userId: string,
): Promise<Map<string, UnlockedBadge>> {
  const data = await readAll<UnlockedBadge>((from, to) => db().from('user_badges')
    .select('badge_key, scope_year, unlocked_at, metadata', { count: 'exact' }).eq('user_id', userId)
    .order('badge_key').order('scope_year', { nullsFirst: true }).range(from, to),
    (row) => unlockKey(row.badge_key, row.scope_year))
  const map = new Map<string, UnlockedBadge>()

  for (const row of data) {
    const key = unlockKey(row.badge_key, row.scope_year)
    map.set(key, row as UnlockedBadge)
  }
  return map
}

/** Composite key for deduplication: "badge_key|null" or "badge_key|2025" */
function unlockKey(badgeKey: string, scopeYear: number | null): string {
  return `${badgeKey}|${scopeYear ?? 'null'}`
}

// ---------------------------------------------------------------------------
// 5. Badge evaluation logic
// ---------------------------------------------------------------------------

interface EvalContext {
  userId: string
  allShows: AttendedShow[]
  coAttendance: CoAttendance[]
  merchItems: MerchForBadges[]
  alreadyUnlocked: Map<string, UnlockedBadge>
}

/** A badge to be newly unlocked */
interface BadgeGrant {
  key: string
  scope_year: number | null
  metadata?: Record<string, unknown>
}

// ---------------------------------------------------------------------------
// 5b. Secret artist badges — curated list
// ---------------------------------------------------------------------------
//
// To add a new secret artist badge:
//   1. Add an entry to SECRET_ARTIST_BADGES below.
//   2. Set `spotify_id` to the artist's Spotify ID (from the URL).
//   3. Give it a unique `key` (convention: "secret_<short_name>").
//   4. Write a custom `name` and `description` — this is what shows
//      when the user unlocks it.
//   5. Optionally set `image_url` for a custom badge image, otherwise
//      the artist's Spotify image from the show data is used.
//
// These badges are HIDDEN until unlocked. The user won't know which
// artists have secret badges. They unlock once (lifetime) when the
// user has attended any show featuring that artist.
// ---------------------------------------------------------------------------

export interface SecretArtistBadge {
  /** Unique badge key stored in DB, e.g. "secret_excision" */
  key: string
  /** Spotify artist ID — matched against the current canonical identity through show_lineup */
  spotify_id: string
  /** Display name shown when unlocked */
  name: string
  /** Flavor text shown when unlocked */
  description: string
  /** Optional custom image URL; falls back to artist image from show data */
  image_url?: string
  /** 'lifetime' = unlocks once ever, 'year' = unlocks each year the artist is seen */
  scope: 'lifetime' | 'year'
}

/**
 * Fetch secret artist badge definitions from the database.
 * These are managed via the admin UI at /my-profile/settings/admin/badges.
 */
export async function fetchSecretArtistBadges(): Promise<SecretArtistBadge[]> {
  return readAll<SecretArtistBadge>((from, to) => db().from('secret_badge_definitions')
    .select('key, spotify_id, name, description, image_url, scope', { count: 'exact' })
    .order('key').range(from, to), (row) => row.key)
}

/**
 * Filter shows to a specific Eastern calendar year by date_time.
 */
function showsForYear(shows: AttendedShow[], year: number): AttendedShow[] {
  return shows.filter((s) => showYear(s.date_time) === year)
}

/**
 * Compute lifetime badges that should be newly unlocked.
 */
function computeLifetimeBadges(ctx: EvalContext): BadgeGrant[] {
  const grants: BadgeGrant[] = []

  function grant(key: string) {
    const k = unlockKey(key, null)
    if (!ctx.alreadyUnlocked.has(k)) {
      grants.push({ key, scope_year: null })
    }
  }

  const shows = ctx.allShows
  const count = shows.length

  // ---- Attendance milestones ----
  if (count >= 1) grant('first_show')
  if (count >= 5) grant('shows_5')
  if (count >= 10) grant('shows_10')
  if (count >= 25) grant('shows_25')
  if (count >= 50) grant('shows_50')
  if (count >= 100) grant('shows_100')

  // ---- Venues (lifetime) ----
  const allVenues = new Set<string>()
  for (const s of shows) {
    allVenues.add(s.venue.toLowerCase().trim())
  }
  if (allVenues.size >= 10) grant('venue_explorer')
  if (allVenues.size >= 25) grant('venue_collector')
  if (allVenues.size >= 50) grant('venue_master')

  // ---- Artists (lifetime) ----
  const artistShowCount = new Map<string, number>()
  const allArtists = new Set<string>()
  for (const s of shows) {
    const seenInShow = new Set<string>()
    for (const a of s.artists) {
      const name = a.key
      allArtists.add(name)
      if (!seenInShow.has(name)) {
        seenInShow.add(name)
        artistShowCount.set(name, (artistShowCount.get(name) ?? 0) + 1)
      }
    }
  }
  const maxArtistCount = artistShowCount.size > 0
    ? Math.max(...artistShowCount.values())
    : 0
  if (maxArtistCount >= 5) grant('artist_devotee')
  if (allArtists.size >= 5) grant('diverse_taste_5')
  if (allArtists.size >= 25) grant('diverse_taste')
  if (allArtists.size >= 50) grant('diverse_taste_50')
  if (allArtists.size >= 100) grant('diverse_taste_100')
  if (allArtists.size >= 250) grant('diverse_taste_250')
  if (allArtists.size >= 500) grant('diverse_taste_500')

  // ---- Social (lifetime) ----
  const showGoingMap = new Map<string, Set<string>>()
  for (const ca of ctx.coAttendance) {
    if (!showGoingMap.has(ca.show_id)) showGoingMap.set(ca.show_id, new Set())
    showGoingMap.get(ca.show_id)!.add(ca.user_id)
  }
  const friendCounts = new Map<string, number>()
  for (const s of shows) {
    const goingSet = showGoingMap.get(s.id) ?? new Set()
    for (const id of goingSet) {
      if (id !== ctx.userId) {
        friendCounts.set(id, (friendCounts.get(id) ?? 0) + 1)
      }
    }
  }
  const maxFriendCount = friendCounts.size > 0
    ? Math.max(...friendCounts.values())
    : 0
  if (maxFriendCount >= 5) grant('dynamic_duo')
  if (maxFriendCount >= 10) grant('inseparable')
  if (friendCounts.size >= 5) grant('the_crew')

  return grants
}

/**
 * Compute year-scoped badges for a specific year.
 */
function computeYearBadges(ctx: EvalContext, year: number): BadgeGrant[] {
  const grants: BadgeGrant[] = []

  function grant(key: string) {
    const k = unlockKey(key, year)
    if (!ctx.alreadyUnlocked.has(k)) {
      grants.push({ key, scope_year: year })
    }
  }

  const shows = showsForYear(ctx.allShows, year)
  const count = shows.length
  if (count === 0) return grants

  // ---- Attendance (year) ----
  if (count >= 12) grant('yearly_warrior')

  // ---- Streaks & Timing ----
  const dates = shows.map((s) => new Date(s.date_time))

  // Back to back
  if (count >= 2) {
    for (let i = 1; i < dates.length; i++) {
      const diff = Math.abs(dates[i].getTime() - dates[i - 1].getTime())
      const diffDays = diff / (1000 * 60 * 60 * 24)
      if (diffDays <= 1.1) {
        grant('back_to_back')
        break
      }
    }
  }

  // Triple threat
  if (count >= 3) {
    for (let i = 0; i <= dates.length - 3; i++) {
      const span =
        (dates[i + 2].getTime() - dates[i].getTime()) / (1000 * 60 * 60 * 24)
      if (span <= 7) {
        grant('three_in_a_week')
        break
      }
    }
  }

  // Weekend warrior (Friday, Saturday or Sunday in Eastern time)
  const weekendCount = dates.filter((d) => {
    const day = showWeekday(d)
    return day === 0 || day === 5 || day === 6
  }).length
  if (weekendCount >= 5) grant('weekend_warrior')

  // Monthly streak of 3
  if (count >= 3) {
    const monthSet = new Set<number>()
    for (const d of dates) {
      monthSet.add(showMonth(d))
    }
    const monthArr = Array.from(monthSet).sort((a, b) => a - b)
    let streak = 1
    for (let i = 1; i < monthArr.length; i++) {
      if (monthArr[i] === monthArr[i - 1] + 1) {
        streak++
        if (streak >= 3) {
          grant('monthly_streak_3')
          break
        }
      } else {
        streak = 1
      }
    }
  }

  // Night owl
  for (const s of shows) {
    if (s.time_local && s.time_local >= '22:00') {
      grant('night_owl')
      break
    }
  }

  // Early bird
  for (const s of shows) {
    if (s.time_local && s.time_local <= '17:00') {
      grant('early_bird')
      break
    }
  }

  // ---- Venues & Cities (year) ----
  const venueCounts = new Map<string, number>()
  const cityCounts = new Map<string, number>()
  for (const s of shows) {
    const v = s.venue.toLowerCase().trim()
    const c = s.city.toLowerCase().trim()
    venueCounts.set(v, (venueCounts.get(v) ?? 0) + 1)
    cityCounts.set(c, (cityCounts.get(c) ?? 0) + 1)
  }
  const maxVenueCount = venueCounts.size > 0
    ? Math.max(...venueCounts.values())
    : 0
  const maxCityCount = cityCounts.size > 0
    ? Math.max(...cityCounts.values())
    : 0

  if (maxVenueCount >= 5) grant('venue_regular')
  if (cityCounts.size >= 3) grant('city_hopper')
  if (maxCityCount >= 10) grant('home_turf')

  // ---- Artists (year) ----
  const artistShowCount = new Map<string, number>()
  const headliners = new Set<string>()
  let showsWithLocal = 0

  for (const s of shows) {
    const seenInShow = new Set<string>()
    let hasLocal = false
    for (const a of s.artists) {
      const name = a.key
      if (!seenInShow.has(name)) {
        seenInShow.add(name)
        artistShowCount.set(name, (artistShowCount.get(name) ?? 0) + 1)
      }
      if (a.billing === 'Headliner') headliners.add(name)
      if (a.billing === 'Local') hasLocal = true
    }
    if (hasLocal) showsWithLocal++
  }

  const maxArtistCount = artistShowCount.size > 0
    ? Math.max(...artistShowCount.values())
    : 0
  if (maxArtistCount >= 3) grant('artist_fan')
  if (headliners.size >= 10) grant('headliner_collector')
  if (showsWithLocal >= 10) grant('local_champion')

  // ---- Social (year) ----
  const showGoingMap = new Map<string, Set<string>>()
  const yearShowIds = new Set(shows.map((s) => s.id))
  for (const ca of ctx.coAttendance) {
    if (!yearShowIds.has(ca.show_id)) continue
    if (!showGoingMap.has(ca.show_id)) showGoingMap.set(ca.show_id, new Set())
    showGoingMap.get(ca.show_id)!.add(ca.user_id)
  }

  let hasSolo = false
  let hasSquad = false
  const allFriends = new Set<string>()

  for (const s of shows) {
    const goingSet = showGoingMap.get(s.id) ?? new Set()
    const goingCount = goingSet.size

    if (goingCount === 1 && goingSet.has(ctx.userId)) hasSolo = true
    if (goingCount >= 6 && goingSet.has(ctx.userId)) hasSquad = true

    for (const id of goingSet) {
      if (id !== ctx.userId) allFriends.add(id)
    }
  }

  if (hasSolo) grant('solo_adventurer')
  if (hasSquad) grant('squad_goals')
  if (allFriends.size >= 10) grant('social_butterfly')

  return grants
}

/**
 * Compute lifetime merch badges.
 */
function computeLifetimeMerchBadges(ctx: EvalContext): BadgeGrant[] {
  const grants: BadgeGrant[] = []
  const items = ctx.merchItems

  function grant(key: string) {
    const k = unlockKey(key, null)
    if (!ctx.alreadyUnlocked.has(k)) {
      grants.push({ key, scope_year: null })
    }
  }

  if (items.length === 0) return grants

  // Item count milestones
  if (items.length >= 1) grant('first_merch')
  if (items.length >= 10) grant('merch_10')
  if (items.length >= 25) grant('merch_25')
  if (items.length >= 50) grant('merch_50')

  // Signed
  const signedCount = items.filter(i => i.is_signed).length
  if (signedCount >= 1) grant('merch_signed')
  if (signedCount >= 5) grant('merch_signed_5')

  // Limited edition
  if (items.some(i => i.is_limited_edition)) grant('merch_limited')

  // Custom
  if (items.some(i => i.is_custom)) grant('merch_custom')

  // Artist variety
  const artists = new Set(items.map(i => i.artist_name.toLowerCase().trim()))
  if (artists.size >= 5) grant('merch_artist_variety')
  if (artists.size >= 10) grant('merch_artist_variety_10')

  // Category variety
  const categories = new Set(items.map(i => i.category))
  if (categories.size >= 5) grant('merch_category_variety')

  // Spending
  const totalSpent = items.reduce((sum, i) => sum + (i.purchase_price_minor ?? 0), 0)
  if (totalSpent >= 50000) grant('merch_big_spender')
  if (totalSpent >= 100000) grant('merch_whale')

  return grants
}

/**
 * Compute year-scoped merch badges for a specific year.
 */
function computeYearMerchBadges(ctx: EvalContext, year: number): BadgeGrant[] {
  const grants: BadgeGrant[] = []

  function grant(key: string) {
    const k = unlockKey(key, year)
    if (!ctx.alreadyUnlocked.has(k)) {
      grants.push({ key, scope_year: year })
    }
  }

  // Filter merch items by purchase_date in the target year. purchase_date is a date-only column
  // ('YYYY-MM-DD', no instant), so its year is the same in every time zone.
  const yearItems = ctx.merchItems.filter(i => {
    if (!i.purchase_date) return false
    return new Date(i.purchase_date).getUTCFullYear() === year
  })

  if (yearItems.length === 0) return grants

  // Yearly haul
  if (yearItems.length >= 5) grant('merch_yearly_5')

  // Show shopper — distinct shows linked
  const linkedShows = new Set(yearItems.filter(i => i.show_id).map(i => i.show_id))
  if (linkedShows.size >= 3) grant('merch_show_linked')

  return grants
}

/**
 * Compute secret artist badges. Lifetime definitions unlock once ever;
 * year-scoped definitions unlock per year the artist is seen.
 */
function computeSecretArtistBadges(
  ctx: EvalContext,
  definitions: SecretArtistBadge[],
  targetYears: number[],
): BadgeGrant[] {
  if (definitions.length === 0) return []

  const grants: BadgeGrant[] = []

  // Collect all spotify IDs seen across ALL shows (for lifetime)
  const seenAllTime = new Map<string, { artist_name: string; image_url?: string }>()
  // Collect spotify IDs seen per year (for year-scoped)
  const seenByYear = new Map<number, Map<string, { artist_name: string; image_url?: string }>>()

  for (const s of ctx.allShows) {
    const year = showYear(s.date_time)
    if (!seenByYear.has(year)) seenByYear.set(year, new Map())
    const yearMap = seenByYear.get(year)!
    for (const a of s.artists) {
      if (!a.spotify_id) continue
      const info = { artist_name: a.name, image_url: a.image_url }
      if (!seenAllTime.has(a.spotify_id)) seenAllTime.set(a.spotify_id, info)
      if (!yearMap.has(a.spotify_id)) yearMap.set(a.spotify_id, info)
    }
  }

  for (const secret of definitions) {
    const meta = (seen: { artist_name: string; image_url?: string }) => ({
      artist_name: seen.artist_name,
      spotify_id: secret.spotify_id,
      image_url: secret.image_url ?? seen.image_url ?? null,
    })

    if (secret.scope === 'year') {
      // Grant per year the artist appeared
      for (const year of targetYears) {
        const k = unlockKey(secret.key, year)
        if (ctx.alreadyUnlocked.has(k)) continue
        const seen = seenByYear.get(year)?.get(secret.spotify_id)
        if (!seen) continue
        grants.push({ key: secret.key, scope_year: year, metadata: meta(seen) })
      }
    } else {
      // Lifetime: unlock once
      const k = unlockKey(secret.key, null)
      if (ctx.alreadyUnlocked.has(k)) continue
      const seen = seenAllTime.get(secret.spotify_id)
      if (!seen) continue
      grants.push({ key: secret.key, scope_year: null, metadata: meta(seen) })
    }
  }

  return grants
}

/**
 * Compute secret merch badges. Uses the same secret artist definitions —
 * if the user owns merch by a secret artist, they get a "secret_merch_<key>" badge.
 * Always lifetime-scoped (unlocks once per artist).
 */
function computeSecretMerchBadges(
  ctx: EvalContext,
  definitions: SecretArtistBadge[],
): BadgeGrant[] {
  if (definitions.length === 0 || ctx.merchItems.length === 0) return []

  const grants: BadgeGrant[] = []

  // Collect all spotify IDs from merch
  const merchAllTime = new Map<string, { artist_name: string; image_url?: string | null }>()

  for (const m of ctx.merchItems) {
    if (!m.artist_spotify_id) continue
    const info = { artist_name: m.artist_name, image_url: m.artist_image_url }
    if (!merchAllTime.has(m.artist_spotify_id)) merchAllTime.set(m.artist_spotify_id, info)
  }

  // Merch badges are always lifetime — owning merch by the artist unlocks once
  for (const secret of definitions) {
    const merchKey = `secret_merch_${secret.key.replace(/^secret_/, '')}`

    const k = unlockKey(merchKey, null)
    if (ctx.alreadyUnlocked.has(k)) continue
    const info = merchAllTime.get(secret.spotify_id)
    if (!info) continue

    grants.push({
      key: merchKey,
      scope_year: null,
      metadata: {
        artist_name: info.artist_name,
        spotify_id: secret.spotify_id,
        image_url: secret.image_url ?? info.image_url ?? null,
      },
    })
  }

  return grants
}

// ---------------------------------------------------------------------------
// 6. Persistence -- idempotent unlock
// ---------------------------------------------------------------------------

/**
 * Inserts newly earned badges in one call; ones already earned are left alone. Returns false, having written nothing,
 * when the member saved an artist selection after `version` was read, so the caller evaluates again.
 */
async function persistBadges(
  userId: string,
  epoch: string,
  grants: BadgeGrant[],
): Promise<boolean> {
  if (grants.length === 0) return true

  const { data, error } = await db().rpc('award_badges', {
    p_user: userId,
    p_badge_epoch: epoch,
    p_awards: grants.map((g) => ({ badge_key: g.key, scope_year: g.scope_year, metadata: g.metadata ?? null })),
  })
  if (error?.code === '40001' || error?.code === '40P01') return false
  if (error) throw new Error('Could not persist badges', { cause: error })
  return data === true
}

// ---------------------------------------------------------------------------
// 7. Public API
// ---------------------------------------------------------------------------

/**
 * Evaluate and persist badges for a single user.
 * @param userId  - the user's `auth.users.id` (uuid)
 * @param years   - optional: only evaluate these year-scoped years (Eastern calendar
 *                  years, lib/show-calendar.ts). If omitted, evaluates all years the
 *                  user has attended shows in.
 * @param now     - the current time; attendance counts only shows that started before it.
 * Returns the list of newly unlocked badge identifiers.
 */
export async function evaluateAndUnlockBadges(
  userId: string,
  years?: number[],
  now: Date = new Date(),
): Promise<string[]> {
  try {
    // Any concurrent writer of badge inputs can invalidate this evaluation.
    for (let attempt = 0; attempt < 3; attempt++) {
      const granted = await evaluateOnce(userId, years, now)
      if (granted) return granted
    }
    throw new Error('Badge eligibility kept changing during evaluation')
  } catch (err) {
    logStatisticsError('badge evaluation', err)
    throw new Error('Could not evaluate badges')
  }
}

async function evaluateOnce(userId: string, years: number[] | undefined, now: Date): Promise<string[] | null> {
    const epoch = await readBadgeInputEpoch()
    const [attendance, selections, alreadyUnlocked, secretDefs, merchItems] =
      await Promise.all([
        fetchAttendance(userId, now),
        readSelections(db(), userId),
        fetchUnlockedBadges(userId),
        fetchSecretArtistBadges(),
        fetchMerchItems(userId),
      ])
    const allShows = attendance(selections)

    const showIds = allShows.map((s) => s.id)
    const coAttendance = await fetchCoAttendance(showIds)

    const ctx: EvalContext = {
      userId,
      allShows,
      coAttendance,
      merchItems,
      alreadyUnlocked,
    }

    // Compute lifetime badges
    const lifetimeGrants = computeLifetimeBadges(ctx)

    // Compute lifetime merch badges
    const lifetimeMerchGrants = computeLifetimeMerchBadges(ctx)

    // Determine which years to evaluate
    const allYears = new Set<number>()
    for (const s of allShows) {
      allYears.add(showYear(s.date_time))
    }
    // Also include years from merch purchase dates
    for (const m of merchItems) {
      if (m.purchase_date) {
        allYears.add(new Date(m.purchase_date).getUTCFullYear())
      }
    }
    const targetYears = years
      ? years.filter((y) => allYears.has(y))
      : Array.from(allYears)

    // Compute secret artist badges (lifetime + year-scoped)
    const secretGrants = computeSecretArtistBadges(ctx, secretDefs, targetYears)

    // Compute secret merch badges (same artist definitions, merch ownership)
    const secretMerchGrants = computeSecretMerchBadges(ctx, secretDefs)

    // Compute year-scoped badges for each target year
    const yearGrants: BadgeGrant[] = []
    for (const y of targetYears) {
      yearGrants.push(...computeYearBadges(ctx, y))
      yearGrants.push(...computeYearMerchBadges(ctx, y))
    }

    const allGrants = [...lifetimeGrants, ...lifetimeMerchGrants, ...secretGrants, ...secretMerchGrants, ...yearGrants]

    if (!await persistBadges(userId, epoch, allGrants)) return null

    return allGrants.map((g) =>
      g.scope_year ? `${g.key}:${g.scope_year}` : g.key,
    )
}

// ---------------------------------------------------------------------------
// 7b. What an artist selection would take away (MAINT-09, Group C)
// ---------------------------------------------------------------------------

/** The badges whose requirement depends on which artists a member saw, besides the curated artist secrets. */
const ARTIST_BADGE = /^(diverse_taste(_[0-9]+)?|artist_devotee|artist_fan|headliner_collector|local_champion)$/

export interface BadgeRemoval {
  key: string
  scope_year: number | null
  name: string
  description: string
}

/**
 * The earned artist badges the member qualifies for with the stored selections but would not once `show` had the
 * selection `next` (null: back to the default). A badge already unsupported before the change (a lineup correction, an
 * import, an administrator's work) is never listed, and only badges the member already holds are ever named, so no
 * hidden secret badge is revealed. Computed with the evaluator's own rules.
 */
export async function badgesRemovedBySelection(
  userId: string,
  showId: string,
  next: ReadonlySet<string> | null,
  now: Date = new Date(),
): Promise<{ badge: BadgeRemoval; award: UnlockedBadge }[]> {
  const [attendance, current, earned, secretDefs] = await Promise.all([
    fetchAttendance(userId, now),
    readSelections(db(), userId),
    fetchUnlockedBadges(userId),
    fetchSecretArtistBadges(),
  ])
  const proposed = new Map(current)
  if (next) proposed.set(showId, next)
  else proposed.delete(showId)

  const eligible = (selections: Selections) => {
    const allShows = attendance(selections)
    const ctx: EvalContext = { userId, allShows, coAttendance: [], merchItems: [], alreadyUnlocked: new Map() }
    const years = [...new Set(allShows.map((s) => showYear(s.date_time)))]
    return new Set([
      ...computeLifetimeBadges(ctx),
      ...years.flatMap((year) => computeYearBadges(ctx, year)),
      ...computeSecretArtistBadges(ctx, secretDefs, years),
    ].map((grant) => unlockKey(grant.key, grant.scope_year)))
  }
  const before = eligible(current)
  const after = eligible(proposed)
  const secrets = new Map(secretDefs.map((def) => [def.key, def]))

  return [...earned.values()]
    .filter((row) => ARTIST_BADGE.test(row.badge_key) || secrets.has(row.badge_key))
    .filter((row) => {
      const key = unlockKey(row.badge_key, row.scope_year)
      return before.has(key) && !after.has(key)
    })
    .map((row) => {
      const definition = secrets.get(row.badge_key) ?? BADGE_MAP[row.badge_key]
      const badge: BadgeRemoval = {
        key: row.badge_key,
        scope_year: row.scope_year,
        name: definition?.name ?? 'Badge',
        description: definition?.description ?? '',
      }
      return { badge, award: row }
    })
    .sort((a, b) => a.badge.name.localeCompare(b.badge.name) || (a.badge.scope_year ?? 0) - (b.badge.scope_year ?? 0))
}

/** An unlocked secret badge, as the owner sees it. Locked ones are never built (MAINT-07.2, DEC-161). */
export interface SecretArtistBadgeWithStatus {
  key: string
  name: string
  description: string
  scope: 'lifetime' | 'year'
  scope_year: number | null
  unlocked: true
  unlocked_at: string | null
  image_url: string | null
  artist_name: string | null
}

/**
 * Locked secret badges as anonymous counts: how many are still hidden for lifetime and for each year, with no key,
 * name, description, artwork or artist. A secret badge's key is derived from its name, so even the key would reveal it.
 */
export interface LockedSecretCounts {
  lifetime: number
  years: Array<{ year: number; count: number }>
}

/**
 * Fetch all badges for a user, organized for the UI: lifetime badges, year-scoped badges per year, the unlocked secret
 * badges and the anonymous count of locked ones.
 */
export async function getUserBadgesGrouped(userId: string): Promise<{
  lifetime: BadgeWithStatus[]
  years: Array<{
    year: number
    badges: BadgeWithStatus[]
  }>
  secretArtists: SecretArtistBadgeWithStatus[]
  lockedSecrets: LockedSecretCounts
  attendedYears: number[]
}> {
  const [unlockedData, allShows, secretDefs] = await Promise.all([
    fetchUnlockedBadges(userId).then((rows) => [...rows.values()]),
    fetchAttendedShowRows(userId, new Date()),
    fetchSecretArtistBadges(),
  ])

  // Build unlock lookup
  const unlockedMap = new Map<string, UnlockedBadge>()
  for (const row of unlockedData) {
    const k = unlockKey(row.badge_key, row.scope_year)
    unlockedMap.set(k, row)
  }

  // Lifetime badges
  const lifetime: BadgeWithStatus[] = LIFETIME_BADGES.map((def) => {
    const u = unlockedMap.get(unlockKey(def.key, null))
    return {
      ...def,
      unlocked: !!u,
      unlocked_at: u?.unlocked_at ?? null,
      scope_year: null,
      metadata: u?.metadata ?? null,
    }
  })

  // Determine all relevant years
  const attendedYears = new Set<number>()
  for (const s of allShows) {
    attendedYears.add(showYear(s.date_time))
  }
  // Also include years from unlocked year-scoped badges
  for (const row of unlockedData) {
    if (row.scope_year != null) attendedYears.add(row.scope_year)
  }

  const sortedYears = Array.from(attendedYears).sort((a, b) => b - a)

  // Secret artist badges. Only an earned row produces an entry; a locked one only adds to an anonymous count, so the
  // response never carries a locked badge's key, name, description, artwork or artist (MAINT-07.2, DEC-161).
  const secretArtists: SecretArtistBadgeWithStatus[] = []
  const lockedSecrets: LockedSecretCounts = { lifetime: 0, years: [] }
  const lockedByYear = new Map<number, number>()
  const addSecret = (
    key: string, name: string, description: string, scopeYear: number | null, imageUrl: string | null | undefined,
  ) => {
    const u = unlockedMap.get(unlockKey(key, scopeYear))
    if (!u) {
      if (scopeYear === null) lockedSecrets.lifetime++
      else lockedByYear.set(scopeYear, (lockedByYear.get(scopeYear) ?? 0) + 1)
      return
    }
    const meta = u.metadata as Record<string, unknown> | null
    secretArtists.push({
      key,
      name,
      description,
      scope: scopeYear === null ? 'lifetime' : 'year',
      scope_year: scopeYear,
      unlocked: true,
      unlocked_at: u.unlocked_at ?? null,
      image_url: imageUrl ?? (meta?.image_url as string | null) ?? null,
      artist_name: (meta?.artist_name as string) ?? null,
    })
  }
  for (const def of secretDefs) {
    if (def.scope === 'year') {
      // One entry per attended year
      for (const year of sortedYears) addSecret(def.key, def.name, def.description, year, def.image_url)
    } else {
      addSecret(def.key, def.name, def.description, null, def.image_url)
    }
    // Secret merch badge — always lifetime (one per artist)
    const merch = secretBadgeDisplay('merch', def.name, def.description)
    addSecret(`secret_merch_${def.key.replace(/^secret_/, '')}`, merch.name, merch.description, null, def.image_url)
  }
  lockedSecrets.years = [...lockedByYear].map(([year, count]) => ({ year, count })).sort((a, b) => b.year - a.year)

  const years = sortedYears.map((year) => {
    const badges: BadgeWithStatus[] = YEAR_BADGES.map((def) => {
      const u = unlockedMap.get(unlockKey(def.key, year))
      return {
        ...def,
        unlocked: !!u,
        unlocked_at: u?.unlocked_at ?? null,
        scope_year: year,
        metadata: u?.metadata ?? null,
      }
    })
    return { year, badges }
  })

  return { lifetime, years, secretArtists, lockedSecrets, attendedYears: sortedYears }
}

/**
 * Backfill: discover all distinct `user_id`s with a "going" RSVP and
 * evaluate badges for each. Unclaimed legacy rows (`user_id` still null)
 * are skipped — there is no stable identity to evaluate until a claim
 * attaches them (MIG-013). Returns a summary.
 */
export async function backfillAllUsers(): Promise<{
  processed: number
  failed: number
  totalNewBadges: number
  details: Array<{ user_id: string; newBadges: string[] }>
}> {
  const users = await readAll<{ id: string; user_id: string }>((from, to) => db()
    .from('rsvps').select('id, user_id', { count: 'exact' }).eq('status', 'going')
    .not('user_id', 'is', null).order('id').range(from, to), (row) => row.id)

  const uniqueUsers = [...new Set(users.map((u) => u.user_id as string))]
  const details: Array<{ user_id: string; newBadges: string[] }> = []
  let totalNew = 0
  let failed = 0

  for (const userId of uniqueUsers) {
    try {
      const newBadges = await evaluateAndUnlockBadges(userId)
      if (newBadges.length > 0) {
        details.push({ user_id: userId, newBadges })
        totalNew += newBadges.length
      }
    } catch { failed++ }
  }

  return { processed: uniqueUsers.length - failed, failed, totalNewBadges: totalNew, details }
}
