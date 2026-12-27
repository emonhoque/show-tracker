// ---------------------------------------------------------------------------
// Achievement eligibility (MAINT-12 implementation design §3 and §5). Pure functions: no database access, no clock.
// The evaluator (lib/badges.ts) reads the member's data, builds a RuleInput and persists what these rules return.
//
// Every rule returns the edition it qualifies for, the date, at its venue, of the earliest qualifying accomplishment
// (`achievedOn`, null when no reliable date exists) and representative evidence: the shows, artist, venue, group or
// merchandise that demonstrate it. Evidence is bounded (at most ten ids) and names no member.
//
// Calendar: every date, month, year and weekday is that of the show's start at its venue, New York's without a venue zone
// (lib/show-calendar.ts, FT-0404). "Consecutive dates" are calendar dates, never elapsed hours.
// ---------------------------------------------------------------------------

import { ACTIVE_DEFINITIONS, secretTwinKey } from '@/lib/achievements/catalogue'
import type { AttendedArtist } from '@/lib/artist-attendance'

export interface RuleShow {
  id: string
  /** Stored start instant, ISO. Orders shows (then id). */
  startsAt: string
  /** Eastern calendar date, yyyy-MM-dd. */
  date: string
  /** Listed local time as entered (`shows.time_local`). */
  time: string | null
  venueKey: string | null
  /** The venue identity id when linked. */
  venueId: string | null
  venueName?: string | null
  cityKey: string | null
  cityName?: string | null
  /** The country the Passport counts for this show (lib/place-identity.ts countedCountry); null when the venue's country is not set. */
  countryKey?: string | null
  groupId: string | null
  /** MAINT-10 classification of the show's group; null when ungrouped or unclassified. */
  groupType: string | null
  /** The artists the member saw at this show (Artists Seen), once each at their highest billing. */
  artists: ReadonlyArray<AttendedArtist & { spotifyId?: string | null }>
  /**
   * The distinct people Going to this show, the member included (MAINT-15 D3): a member account by its id; an unclaimed
   * historical attendee by its pinned legacy identity (`legacy:<id>`), or by the account that has since claimed it, so a
   * claimed person is counted once whatever the claim order. Never derived from display names; never stored.
   */
  going: ReadonlySet<string>
  /**
   * Going RSVPs on this show with neither an account nor a pinned identity. Each is one person at this show only: it
   * counts toward Solo Adventurer and Squad Goals, and never toward a pair, the crew or Social Butterfly.
   */
  unnamedGoing?: number
}

export interface RuleGroup {
  /** Distinct Eastern dates of every show in the group, attended or not. */
  dates: readonly string[]
  /** A show of the group starts at or after the evaluation time. */
  hasFuture: boolean
}

export interface RuleMerch {
  id: string
  /** Shared artist key (lib/artist-attendance.ts artistKey); null when the item names no artist. */
  artistKey: string | null
  artistId: string | null
  artistName?: string | null
  spotifyId: string | null
  signed: boolean
  limited: boolean
  custom: boolean
  /** yyyy-MM-dd or null. */
  purchaseDate: string | null
}

export interface RuleSecret {
  key: string
  spotifyId: string
  scope: 'lifetime' | 'year'
}

export interface RuleInput {
  userId: string
  shows: readonly RuleShow[]
  groups: ReadonlyMap<string, RuleGroup>
  merch: readonly RuleMerch[]
  secrets?: readonly RuleSecret[]
}

export interface Evidence {
  shows?: string[]
  artist?: string
  venue?: string
  group?: string
  merch?: string[]
}

export interface Qualification {
  key: string
  scopeYear: number | null
  achievedOn: string | null
  evidence: Evidence
}

const EVIDENCE_LIMIT = 10
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

// ---- Calendar helpers on yyyy-MM-dd strings (UTC arithmetic counts days only) -------------------------------------

const dayNumber = (date: string) => Date.UTC(Number(date.slice(0, 4)), Number(date.slice(5, 7)) - 1, Number(date.slice(8, 10))) / 86_400_000
const yearOf = (date: string) => Number(date.slice(0, 4))
const monthIndex = (date: string) => yearOf(date) * 12 + Number(date.slice(5, 7)) - 1
const weekdayOf = (date: string) => new Date(dayNumber(date) * 86_400_000).getUTCDay()

/** d plus whole calendar years; 29 February maps to 28 February in a non-leap year (R-06). */
export function addYears(date: string, years: number): string {
  const year = yearOf(date) + years
  const month = date.slice(5, 7)
  let day = date.slice(8, 10)
  if (month === '02' && day === '29' && !(year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0))) day = '28'
  return `${String(year).padStart(4, '0')}-${month}-${day}`
}

const limited = (ids: readonly string[]) => [...new Set(ids)].slice(0, EVIDENCE_LIMIT)
/** The other people Going, in a fixed order, so the result never depends on the order rows were read in. */
/** The `going` key of an unclaimed historical attendee: this prefix and the pinned legacy identity's id. */
export const LEGACY_PREFIX = 'legacy:'
export const othersGoing =(show: RuleShow, userId: string) => [...show.going].filter((id) => id !== userId).sort()
/** Everyone Going to the show, unclaimed attendees without a pinned identity included (MAINT-15 D3). */
export const peopleGoing = (show: RuleShow) => show.going.size + Math.max(0, show.unnamedGoing ?? 0)
const artistEvidence = (artistId: string | null | undefined): Evidence => (artistId && UUID.test(artistId) ? { artist: artistId } : {})

export function sortShows(shows: readonly RuleShow[]): RuleShow[] {
  return [...new Map(shows.map((show) => [show.id, show])).values()]
    .sort((a, b) => Date.parse(a.startsAt) - Date.parse(b.startsAt) || a.id.localeCompare(b.id))
}

/** Group shows by an eligible identity, crediting each show once per identity. */
export function showsByRecord(shows: readonly RuleShow[], keysOf: (show: RuleShow) => Iterable<string | null>) {
  const records = new Map<string, RuleShow[]>()
  for (const show of shows) {
    for (const key of new Set(keysOf(show))) {
      if (!key) continue
      const record = records.get(key)
      if (record) record.push(show)
      else records.set(key, [show])
    }
  }
  return records
}

/** The show's country as the Passport counts it: only at an identified venue (a placeholder venue has no stamp). */
export const countryOf = (show: RuleShow): Array<string | null> => [show.venueKey && show.countryKey ? show.countryKey : null]

export const isWeekendShow = (show: RuleShow) => [0, 5, 6].includes(weekdayOf(show.date))
export const isNightShow = (show: RuleShow) => !!show.time && show.time >= '22:00'
export const isEarlyShow = (show: RuleShow) =>
  !!show.time && /^([01]\d|2[0-3]):[0-5]\d/.test(show.time) && show.time < '16:00' && show.groupType !== 'festival'
export const isNewYearsEveShow = (show: RuleShow) => show.date.endsWith('-12-31')

// ---- Generic walkers ----------------------------------------------------------------------------------------------

/** The show at which a growing count of distinct keys first reached each threshold. */
function distinctThresholds(shows: readonly RuleShow[], keysOf: (show: RuleShow) => Iterable<string | null>, thresholds: readonly number[]) {
  const seen = new Set<string>()
  const reached = new Map<number, RuleShow>()
  for (const show of shows) {
    for (const key of keysOf(show)) if (key) seen.add(key)
    for (const threshold of thresholds) if (!reached.has(threshold) && seen.size >= threshold) reached.set(threshold, show)
    if (reached.size === thresholds.length) break
  }
  return reached
}

/** The first moment some single key was counted at `threshold` distinct shows, with that key and its shows. */
function firstRepeat(shows: readonly RuleShow[], keysOf: (show: RuleShow) => Iterable<string | null>, threshold: number) {
  const counts = new Map<string, string[]>()
  for (const show of shows) {
    for (const key of new Set(keysOf(show))) {
      if (!key) continue
      const list = counts.get(key) ?? []
      list.push(show.id)
      counts.set(key, list)
      if (list.length >= threshold) return { show, key, shows: list }
    }
  }
  return null
}

/** The show at which the number of shows passing `test` first reached `threshold`. */
function nthMatching(shows: readonly RuleShow[], test: (show: RuleShow) => boolean, threshold: number) {
  let count = 0
  for (const show of shows) {
    if (test(show) && ++count >= threshold) return show
  }
  return null
}

// ---- Rules --------------------------------------------------------------------------------------------------------

const TRACK_THRESHOLDS = (track: string) => ACTIVE_DEFINITIONS.filter((d) => d.tier?.track === track)
  .map((d) => ({ key: d.key, threshold: d.tier!.threshold }))

function lifetimeShowRules(input: RuleInput, shows: readonly RuleShow[]): Qualification[] {
  const result: Qualification[] = []
  const add = (key: string, show: RuleShow, evidence: Evidence = {}) =>
    result.push({ key, scopeYear: null, achievedOn: show.date, evidence: { shows: [show.id], ...evidence } })

  for (const { key, threshold } of TRACK_THRESHOLDS('show_attendance')) {
    const show = shows[threshold - 1]
    if (show) add(key, show)
  }
  const artistTiers = TRACK_THRESHOLDS('artist_discovery')
  const artists = distinctThresholds(shows, (show) => show.artists.map((a) => a.key), artistTiers.map((t) => t.threshold))
  for (const { key, threshold } of artistTiers) { const show = artists.get(threshold); if (show) add(key, show) }

  const venueTiers = TRACK_THRESHOLDS('venue_exploration')
  const venues = distinctThresholds(shows, (show) => [show.venueKey], venueTiers.map((t) => t.threshold))
  for (const { key, threshold } of venueTiers) { const show = venues.get(threshold); if (show) add(key, show) }

  const cityTiers = TRACK_THRESHOLDS('new_territory')
  const cities = distinctThresholds(shows, (show) => [show.cityKey], cityTiers.map((t) => t.threshold))
  for (const { key, threshold } of cityTiers) { const show = cities.get(threshold); if (show) add(key, show) }

  const countryTiers = TRACK_THRESHOLDS('around_the_world')
  const countries = distinctThresholds(shows, countryOf, countryTiers.map((t) => t.threshold))
  for (const { key, threshold } of countryTiers) { const show = countries.get(threshold); if (show) add(key, show) }

  const devotee = firstRepeat(shows, (show) => show.artists.map((a) => a.key), 5)
  if (devotee) {
    const artistId = devotee.key.startsWith('artist:') ? devotee.key.slice(7) : null
    result.push({ key: 'artist_devotee', scopeYear: null, achievedOn: devotee.show.date,
      evidence: { shows: limited(devotee.shows), ...artistEvidence(artistId) } })
  }

  // Co-attendance: the other people Going, never stored in evidence (only the shows).
  const others = (show: RuleShow) => othersGoing(show, input.userId)
  for (const { key, threshold } of TRACK_THRESHOLDS('co_attendance')) {
    const pair = firstRepeat(shows, others, threshold)
    if (pair) result.push({ key, scopeYear: null, achievedOn: pair.show.date, evidence: { shows: limited(pair.shows) } })
  }
  const crew = distinctThresholds(shows, others, [5]).get(5)
  if (crew) add('the_crew', crew)

  // Then and Now (R-06) and Moved Up (R-05): stable artist identities only.
  let thenAndNow: { first: RuleShow; later: RuleShow; artistId: string } | null = null
  let movedUp: { support: RuleShow; headline: RuleShow; artistId: string } | null = null
  const firstSeen = new Map<string, RuleShow>()
  const firstSupport = new Map<string, RuleShow>()
  for (const show of shows) {
    for (const artist of show.artists) {
      if (!artist.artistId) continue
      const first = firstSeen.get(artist.artistId)
      if (!first) firstSeen.set(artist.artistId, show)
      else if (!thenAndNow && show.date >= addYears(first.date, 5)) thenAndNow = { first, later: show, artistId: artist.artistId }
      const support = firstSupport.get(artist.artistId)
      if (artist.billing === 'Headliner' && support && support.date < show.date && !movedUp) {
        movedUp = { support, headline: show, artistId: artist.artistId }
      }
      if ((artist.billing === 'Support' || artist.billing === 'Local') && !support) firstSupport.set(artist.artistId, show)
    }
  }
  if (thenAndNow) result.push({ key: 'then_and_now', scopeYear: null, achievedOn: thenAndNow.later.date,
    evidence: { shows: [thenAndNow.first.id, thenAndNow.later.id], artist: thenAndNow.artistId } })
  if (movedUp) result.push({ key: 'moved_up', scopeYear: null, achievedOn: movedUp.headline.date,
    evidence: { shows: [movedUp.support.id, movedUp.headline.id], artist: movedUp.artistId } })

  const festival = shows.find((show) => show.groupType === 'festival')
  if (festival) add('festival_debut', festival, festival.groupId ? { group: festival.groupId } : {})
  return result
}

function yearShowRules(input: RuleInput, year: number, inYear: readonly RuleShow[]): Qualification[] {
  const result: Qualification[] = []
  const add = (key: string, show: RuleShow, evidence: Evidence = {}) =>
    result.push({ key, scopeYear: year, achievedOn: show.date, evidence: { shows: [show.id], ...evidence } })
  if (inYear.length === 0) return result

  const twelfth = inYear[11]
  if (twelfth) add('yearly_warrior', twelfth)

  const fan = firstRepeat(inYear, (show) => show.artists.map((a) => a.key), 3)
  if (fan) result.push({ key: 'artist_fan', scopeYear: year, achievedOn: fan.show.date,
    evidence: { shows: limited(fan.shows), ...artistEvidence(fan.key.startsWith('artist:') ? fan.key.slice(7) : null) } })
  const headliners = distinctThresholds(inYear, (show) => show.artists.filter((a) => a.billing === 'Headliner').map((a) => a.key), [10]).get(10)
  if (headliners) add('headliner_collector', headliners)
  const local = nthMatching(inYear, (show) => show.artists.some((a) => a.billing === 'Local'), 10)
  if (local) add('local_champion', local)

  const regular = firstRepeat(inYear, (show) => [show.venueKey], 5)
  if (regular) {
    const venueId = regular.key.startsWith('venue:') ? regular.key.slice(6) : null
    result.push({ key: 'venue_regular', scopeYear: year, achievedOn: regular.show.date,
      evidence: { shows: limited(regular.shows), ...(venueId ? { venue: venueId } : {}) } })
  }
  const hopper = distinctThresholds(inYear, (show) => [show.cityKey], [3]).get(3)
  if (hopper) add('city_hopper', hopper)
  const turf = firstRepeat(inYear, (show) => [show.cityKey], 10)
  if (turf) result.push({ key: 'home_turf', scopeYear: year, achievedOn: turf.show.date, evidence: { shows: limited(turf.shows) } })

  const weekend = nthMatching(inYear, isWeekendShow, 5)
  if (weekend) add('weekend_warrior', weekend)
  const owl = inYear.find(isNightShow)
  if (owl) add('night_owl', owl)
  const early = inYear.find(isEarlyShow)
  if (early) add('early_bird_v2', early)

  const byDate = new Map<string, RuleShow[]>()
  let doubleheader: RuleShow[] | null = null
  for (const show of inYear) {
    const list = byDate.get(show.date) ?? []
    list.push(show)
    byDate.set(show.date, list)
    if (!doubleheader && list.length >= 2) doubleheader = [...list]
  }
  if (doubleheader) result.push({ key: 'doubleheader', scopeYear: year, achievedOn: doubleheader[1].date,
    evidence: { shows: doubleheader.slice(0, 2).map((s) => s.id) } })
  const eve = inYear.find(isNewYearsEveShow)
  if (eve) add('new_years_eve', eve)
  const months = new Set<number>()
  for (const show of inYear) {
    months.add(monthIndex(show.date))
    if (months.size === 12) { add('twelve_months', show); break }
  }

  const others = (show: RuleShow) => othersGoing(show, input.userId)
  const solo = inYear.find((show) => show.going.has(input.userId) && peopleGoing(show) === 1)
  if (solo) add('solo_adventurer', solo)
  const squad = inYear.find((show) => show.going.has(input.userId) && peopleGoing(show) >= 6)
  if (squad) add('squad_goals', squad)
  const butterfly = distinctThresholds(inYear, others, [6]).get(6)
  if (butterfly) add('social_butterfly', butterfly)
  return result
}

/** Streaks credited to the year they complete (R-02); they may cross 31 December. */
function streakRules(shows: readonly RuleShow[]): Qualification[] {
  const result: Qualification[] = []
  const credited = new Set<string>()
  const credit = (key: string, achievedOn: string, showIds: string[]) => {
    const id = `${key}|${yearOf(achievedOn)}`
    if (credited.has(id)) return
    credited.add(id)
    result.push({ key, scopeYear: yearOf(achievedOn), achievedOn, evidence: { shows: limited(showIds) } })
  }
  const firstOnDate = new Map<number, RuleShow>()
  for (const show of shows) if (!firstOnDate.has(dayNumber(show.date))) firstOnDate.set(dayNumber(show.date), show)
  for (const [day, show] of firstOnDate) {
    const previous = firstOnDate.get(day - 1)
    if (previous) credit('back_to_back_v2', show.date, [previous.id, show.id])
    const before = firstOnDate.get(day - 2)
    if (previous && before) credit('marathon', show.date, [before.id, previous.id, show.id])
  }
  // Three-Peat (R-15): three distinct shows, which may share a date, within seven consecutive dates.
  for (let k = 2; k < shows.length; k++) {
    if (dayNumber(shows[k].date) - dayNumber(shows[k - 2].date) <= 6) {
      credit('three_in_a_week_v2', shows[k].date, [shows[k - 2].id, shows[k - 1].id, shows[k].id])
    }
  }
  const firstInMonth = new Map<number, RuleShow>()
  for (const show of shows) if (!firstInMonth.has(monthIndex(show.date))) firstInMonth.set(monthIndex(show.date), show)
  for (const [month, show] of firstInMonth) {
    const one = firstInMonth.get(month - 1)
    const two = firstInMonth.get(month - 2)
    if (one && two) credit('monthly_streak_3', show.date, [two.id, one.id, show.id])
  }
  return result
}

/** Festival Finisher (R-03) and On the Road (R-04, revised by the owner's MAINT-12 approval). */
export function qualifyingGroups(input: RuleInput, shows: readonly RuleShow[]): Qualification[] {
  const result: Qualification[] = []
  const byGroup = new Map<string, RuleShow[]>()
  for (const show of shows) {
    if (!show.groupId) continue
    const list = byGroup.get(show.groupId) ?? []
    list.push(show)
    byGroup.set(show.groupId, list)
  }
  for (const [groupId, attended] of byGroup) {
    const type = attended[0].groupType
    if (type === 'festival') {
      const group = input.groups.get(groupId)
      if (!group || group.hasFuture) continue
      const dates = [...new Set(group.dates)].sort()
      if (dates.length < 2) continue
      const attendedDates = new Set(attended.map((show) => show.date))
      if (!dates.every((date) => attendedDates.has(date))) continue
      const last = dates[dates.length - 1]
      result.push({ key: 'festival_finisher', scopeYear: yearOf(last), achievedOn: last,
        evidence: { group: groupId, shows: limited(dates.map((date) => attended.find((show) => show.date === date)!.id)) } })
    } else if (type === 'tour') {
      // Each edition needs two attended dates of the tour that no earlier edition used: consecutive disjoint pairs.
      const firstByDate = new Map<string, RuleShow>()
      for (const show of attended) if (!firstByDate.has(show.date)) firstByDate.set(show.date, show)
      const ordered = [...firstByDate.values()]
      for (let i = 1; i < ordered.length; i += 2) {
        const [a, b] = [ordered[i - 1], ordered[i]]
        result.push({ key: 'on_the_road', scopeYear: yearOf(b.date), achievedOn: b.date, evidence: { group: groupId, shows: [a.id, b.id] } })
      }
    }
  }
  return result
}

function groupRules(input: RuleInput, shows: readonly RuleShow[]): Qualification[] {
  const editions = new Map<string, Qualification>()
  for (const match of qualifyingGroups(input, shows)) {
    const id = `${match.key}|${match.scopeYear}`
    const existing = editions.get(id)
    if (!existing || (match.achievedOn ?? '') < (existing.achievedOn ?? '')) editions.set(id, match)
  }
  return [...editions.values()]
}

/**
 * Merch thresholds: the Nth qualifying item's purchase date, only when every qualifying item has one (created_at is a
 * recording date and is never used). Items are rows; quantity is not multiplied (R-14).
 */
function merchRules(items: readonly RuleMerch[]): Qualification[] {
  const result: Qualification[] = []
  const threshold = (key: string, qualifying: readonly RuleMerch[], n: number) => {
    if (qualifying.length < n) return
    const dated = qualifying.every((item) => !!item.purchaseDate)
    const ordered = [...qualifying].sort((a, b) => (a.purchaseDate ?? '').localeCompare(b.purchaseDate ?? '') || a.id.localeCompare(b.id))
    // Without complete purchase dates no item is known to be the Nth: the evidence is a representative set instead.
    result.push({ key, scopeYear: null, achievedOn: dated ? ordered[n - 1].purchaseDate : null,
      evidence: { merch: dated ? [ordered[n - 1].id] : limited(ordered.slice(0, n).map((item) => item.id)) } })
  }
  for (const { key, threshold: n } of TRACK_THRESHOLDS('merch_collection')) threshold(key, items, n)
  const signed = items.filter((item) => item.signed)
  for (const { key, threshold: n } of TRACK_THRESHOLDS('signed_collection')) threshold(key, signed, n)
  threshold('merch_limited', items.filter((item) => item.limited), 1)
  threshold('merch_custom', items.filter((item) => item.custom), 1)

  // Artist Collection: distinct shared artist keys. Only items that name an artist decide whether it is dated
  // (MAINT-15 gap 3): an undated item without an artist cannot change when a distinct artist was reached.
  const dated = items.every((item) => !item.artistKey || !!item.purchaseDate)
  const ordered = [...items].sort((a, b) => (a.purchaseDate ?? '').localeCompare(b.purchaseDate ?? '') || a.id.localeCompare(b.id))
  for (const { key, threshold: n } of TRACK_THRESHOLDS('artist_collection')) {
    const seen = new Set<string>()
    let reached: RuleMerch | null = null
    for (const item of ordered) {
      if (item.artistKey) seen.add(item.artistKey)
      if (seen.size >= n) { reached = item; break }
    }
    if (reached) result.push({ key, scopeYear: null, achievedOn: dated ? reached.purchaseDate : null, evidence: dated ? { merch: [reached.id] } : {} })
  }
  return result
}

/** Secret attendance and merchandise twins for the given (active) definitions. */
function secretRules(input: RuleInput, shows: readonly RuleShow[]): Qualification[] {
  const result: Qualification[] = []
  for (const secret of input.secrets ?? []) {
    const seen = shows.flatMap((show) => {
      const artist = show.artists.find((a) => a.spotifyId === secret.spotifyId)
      return artist ? [{ show, artistId: artist.artistId }] : []
    })
    if (secret.scope === 'year') {
      const years = new Set<number>()
      for (const { show, artistId } of seen) {
        const year = yearOf(show.date)
        if (years.has(year)) continue
        years.add(year)
        result.push({ key: secret.key, scopeYear: year, achievedOn: show.date, evidence: { shows: [show.id], ...artistEvidence(artistId) } })
      }
    } else if (seen[0]) {
      result.push({ key: secret.key, scopeYear: null, achievedOn: seen[0].show.date,
        evidence: { shows: [seen[0].show.id], ...artistEvidence(seen[0].artistId) } })
    }
    const items = input.merch.filter((item) => item.spotifyId === secret.spotifyId)
    if (items.length > 0) {
      const dated = items.every((item) => !!item.purchaseDate)
      const ordered = [...items].sort((a, b) => (a.purchaseDate ?? '').localeCompare(b.purchaseDate ?? '') || a.id.localeCompare(b.id))
      result.push({ key: secretTwinKey(secret.key), scopeYear: null, achievedOn: dated ? ordered[0].purchaseDate : null,
        evidence: { merch: [ordered[0].id] } })
    }
  }
  return result
}

/**
 * Every edition the member qualifies for now: lifetime awards, every yearly edition in every year, secrets. The caller
 * removes editions already held and limits yearly editions to the requested years.
 */
export function qualifications(input: RuleInput): Qualification[] {
  const shows = sortShows(input.shows)
  const byYear = new Map<number, RuleShow[]>()
  for (const show of shows) {
    const year = yearOf(show.date)
    const list = byYear.get(year) ?? []
    list.push(show)
    byYear.set(year, list)
  }
  return [
    ...lifetimeShowRules(input, shows),
    ...[...byYear].flatMap(([year, list]) => yearShowRules(input, year, list)),
    ...streakRules(shows),
    ...groupRules(input, shows),
    ...merchRules(input.merch),
    ...secretRules(input, shows),
  ]
}

// ---- Progress (Badges page, §6.4) ---------------------------------------------------------------------------------

export interface ProgressFigures {
  shows: number
  artists: number
  venues: number
  cities: number
  countries: number
  /** Most shows with one other member. */
  bestPair: number
  crew: number
  /** Most shows with one artist (never the artist's name, R-18). */
  bestArtist: number
  merchItems: number
  signedItems: number
  merchArtists: number
  /** This Eastern year's figures for yearly rules. */
  year: {
    year: number
    shows: number
    bestArtist: number
    headliners: number
    localShows: number
    bestVenue: number
    cities: number
    bestCity: number
    weekendShows: number
    months: number
    members: number
    /** Longest run of consecutive calendar months with a show that ends this year (On a Roll). */
    monthRun: number
    /** Longest run of consecutive calendar dates with a show that ends this year (Marathon). */
    dateRun: number
    /** Most shows within seven consecutive dates, for a window that ends this year (Three-Peat). */
    weekShows: number
  }
}

/** The year a day number (days since 1970-01-01) falls in. */
const yearOfDay = (day: number) => new Date(day * 86_400_000).getUTCFullYear()

/**
 * The longest run of consecutive integers (day numbers or month indexes) whose last element satisfies `endsIn`. This is
 * the figure the streak rules award on: a streak is credited to the year of any element that completes a run of the
 * required length, so a run of N reaches the award's threshold exactly when the rules credit that year.
 */
export function longestRunEndingIn(values: Iterable<number>, endsIn: (value: number) => boolean): number {
  const sorted = [...new Set(values)].sort((a, b) => a - b)
  let best = 0
  let length = 0
  sorted.forEach((value, index) => {
    length = index > 0 && value === sorted[index - 1] + 1 ? length + 1 : 1
    if (endsIn(value)) best = Math.max(best, length)
  })
  return best
}

/** Most distinct shows in any window of seven consecutive dates whose last show falls in `year`. `shows` are sorted by start. */
export function mostShowsInAWeekEndingIn(shows: readonly Pick<RuleShow, 'date'>[], year: number): number {
  let best = 0
  let first = 0
  shows.forEach((show, index) => {
    while (dayNumber(show.date) - dayNumber(shows[first].date) > 6) first++
    if (yearOf(show.date) === year) best = Math.max(best, index - first + 1)
  })
  return best
}

/** Current eligible statistics for progress display. Earned status never comes from here, only from stored awards. */
export function progressFigures(input: RuleInput, currentYear: number): ProgressFigures {
  const shows = sortShows(input.shows)
  const others = (show: RuleShow) => othersGoing(show, input.userId)
  const most =(list: readonly RuleShow[], keysOf: (show: RuleShow) => Iterable<string | null>) =>
    Math.max(0, ...Array.from(showsByRecord(list, keysOf).values(), (record) => record.length))
  const distinct = (list: readonly RuleShow[], keysOf: (show: RuleShow) => Iterable<string | null>) =>
    new Set(list.flatMap((show) => [...keysOf(show)].filter((key): key is string => !!key))).size
  const inYear = shows.filter((show) => yearOf(show.date) === currentYear)
  return {
    shows: shows.length,
    artists: distinct(shows, (show) => show.artists.map((a) => a.key)),
    venues: distinct(shows, (show) => [show.venueKey]),
    cities: distinct(shows, (show) => [show.cityKey]),
    countries: distinct(shows, countryOf),
    bestPair: most(shows, others),
    crew: distinct(shows, others),
    bestArtist: most(shows, (show) => show.artists.map((a) => a.key)),
    merchItems: input.merch.length,
    signedItems: input.merch.filter((item) => item.signed).length,
    merchArtists: new Set(input.merch.flatMap((item) => (item.artistKey ? [item.artistKey] : []))).size,
    year: {
      year: currentYear,
      shows: inYear.length,
      bestArtist: most(inYear, (show) => show.artists.map((a) => a.key)),
      headliners: distinct(inYear, (show) => show.artists.filter((a) => a.billing === 'Headliner').map((a) => a.key)),
      localShows: inYear.filter((show) => show.artists.some((a) => a.billing === 'Local')).length,
      bestVenue: most(inYear, (show) => [show.venueKey]),
      cities: distinct(inYear, (show) => [show.cityKey]),
      bestCity: most(inYear, (show) => [show.cityKey]),
      weekendShows: inYear.filter((show) => [0, 5, 6].includes(weekdayOf(show.date))).length,
      months: new Set(inYear.map((show) => monthIndex(show.date))).size,
      members: distinct(inYear, others),
      monthRun: longestRunEndingIn(shows.map((show) => monthIndex(show.date)), (month) => Math.floor(month / 12) === currentYear),
      dateRun: longestRunEndingIn(shows.map((show) => dayNumber(show.date)), (day) => yearOfDay(day) === currentYear),
      weekShows: mostShowsInAWeekEndingIn(shows, currentYear),
    },
  }
}
