// MAINT-17: the review model (DEC-282). Pure and client-safe: matching suggestions, per-show validation and status,
// duplicate rules, the final summary and the approved batch. The server uses the same matching functions in
// /resolve; the duplicate rules are repeated in SQL inside public.run_show_import (MIG-045), which is authoritative at
// execution. Nothing here writes anything.
import { normalizedArtistName } from '@/lib/artist-attendance'
import { looseKey } from '@/lib/loose-key'
import { cityAttendanceKey } from '@/lib/entities'
import { BILLING_POSITION, type Billing } from '@/lib/show-import/billing'
import type { ImportManifest } from '@/lib/show-import/contract'
import { isTicketProviderKey } from '@/lib/ticket-providers'
import { bostonToUTC, showClockOf } from '@/lib/time'
import { validateCity, validateDate, validateNotes, validateTime, validateTitle, validateUrl, validateVenue } from '@/lib/validation'

// ---- Keys ------------------------------------------------------------------------------------------------------------

/** The exact key: the same rule as private.artist_name_key (NFC, whitespace collapsed and trimmed, ASCII case folded). */
export { looseKey }

export const nameKey = (value: string | null | undefined) => normalizedArtistName(value ?? '')

function editDistance(a: string, b: string, cap: number): number {
  if (Math.abs(a.length - b.length) > cap) return cap + 1
  let previous = Array.from({ length: b.length + 1 }, (_, i) => i)
  for (let i = 1; i <= a.length; i++) {
    const current = [i]
    let best = i
    for (let j = 1; j <= b.length; j++) {
      current[j] = Math.min(previous[j] + 1, current[j - 1] + 1, previous[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1))
      best = Math.min(best, current[j])
    }
    if (best > cap) return cap + 1
    previous = current
  }
  return previous[b.length]
}

/** Similar names: equal loosely, one containing the other (4+ characters), or at most two edits apart (6+ characters). */
export function similarNames(a: string, b: string): boolean {
  const x = looseKey(a)
  const y = looseKey(b)
  if (!x || !y) return false
  if (x === y) return true
  if (Math.min(x.length, y.length) >= 4 && (x.includes(y) || y.includes(x))) return true
  return Math.min(x.length, y.length) >= 6 && editDistance(x, y, 2) <= 2
}

// ---- Existing records (from /resolve) ---------------------------------------------------------------------------------

export interface ExistingVenue {
  id: string
  name: string
  city: string
  address: string | null
  slug: string | null
  /** The clock its shows are written in; null or absent when none is set (then Eastern). */
  time_zone?: string | null
  /** Alternative names (MAINT-22). A match on one in the same city is a suggestion, never an automatic link. */
  aliases?: string[]
}
export interface ExistingArtist { id: string; artist_name: string; disambiguation: string | null; spotify_id: string | null; slug: string | null; image_url: string | null }
export interface ExistingGroup {
  id: string
  name: string
  type: 'tour' | 'festival' | 'other' | null
  slug: string | null
  /** The shows the group holds now (MAINT-18A), read with the candidates so a join is judged on what is stored, not on the package. */
  stats?: { count: number; cities: string[]; first: string | null; last: string | null }
}
export interface ExistingShow {
  id: string
  slug: string | null
  title: string
  /** Its calendar date at the venue, YYYY-MM-DD. */
  date: string
  time_local: string
  venue: string
  city: string
  venue_id: string | null
  artists: Array<{ name: string; artist_id: string | null; billing?: string | null }>
  poster_url: string | null
  group_name: string | null
  /** Current values captured with the candidate, checked against the locked show at apply time. */
  enrichment?: {
    date_time: string
    series_id: string | null
    lineup_revision: number
    ticket_url: string | null
    ticket_provider: string | null
  }
}

export type MatchReason = 'spotify' | 'exact' | 'alias' | 'similar' | 'picked'
export type Candidate<T> = T & { reason: MatchReason }
export type SpotifyCheck =
  | { state: 'verified'; name: string; image_url: string | null }
  | { state: 'missing' }
  | { state: 'unchecked' }

export interface ResolveResult {
  venues: Record<string, Candidate<ExistingVenue>[]>
  artists: Record<string, { candidates: Candidate<ExistingArtist>[]; spotify: SpotifyCheck | null }>
  groups: Record<string, Candidate<ExistingGroup>[]>
  shows: ExistingShow[]
}

const CANDIDATE_LIMIT = 8

export function venueCandidates(venue: { name: string; city: string }, all: readonly ExistingVenue[]): Candidate<ExistingVenue>[] {
  const name = nameKey(venue.name)
  const city = nameKey(venue.city)
  const found: Candidate<ExistingVenue>[] = []
  for (const existing of all) {
    if (nameKey(existing.name) === name && nameKey(existing.city) === city) found.push({ ...existing, reason: 'exact' })
    else if (nameKey(existing.city) === city && (existing.aliases ?? []).some((alias) => nameKey(alias) === name)) found.push({ ...existing, reason: 'alias' })
    else if (similarNames(existing.name, venue.name)) found.push({ ...existing, reason: 'similar' })
  }
  return rank(found)
}

export function artistCandidates(artist: { name: string; spotify_id?: string | null }, all: readonly ExistingArtist[]): Candidate<ExistingArtist>[] {
  const name = nameKey(artist.name)
  const found: Candidate<ExistingArtist>[] = []
  for (const existing of all) {
    if (artist.spotify_id && existing.spotify_id === artist.spotify_id) found.push({ ...existing, reason: 'spotify' })
    else if (nameKey(existing.artist_name) === name) found.push({ ...existing, reason: 'exact' })
    else if (similarNames(existing.artist_name, artist.name)) found.push({ ...existing, reason: 'similar' })
  }
  return rank(found)
}

export function groupCandidates(group: { name: string }, all: readonly ExistingGroup[]): Candidate<ExistingGroup>[] {
  const name = nameKey(group.name)
  return rank(all.flatMap((existing): Candidate<ExistingGroup>[] => nameKey(existing.name) === name ? [{ ...existing, reason: 'exact' }]
    : similarNames(existing.name, group.name) ? [{ ...existing, reason: 'similar' }] : []))
}

const REASON_ORDER: Record<MatchReason, number> = { spotify: 0, exact: 1, alias: 2, similar: 3, picked: 4 }
function rank<T extends { reason: MatchReason }>(list: T[]): T[] {
  return list.sort((a, b) => REASON_ORDER[a.reason] - REASON_ORDER[b.reason]).slice(0, CANDIDATE_LIMIT)
}

// ---- Resolutions --------------------------------------------------------------------------------------------------------

export type EntityKind = 'venue' | 'artist' | 'group'
export type Resolution =
  | { mode: 'existing'; id: string }
  /**
   * Create a record. For an artist, `spotify` says whether the package's Spotify ID is kept (false: an explicit "no Spotify
   * profile"). A new group is created only while it qualifies under the grouping rule (MAINT-18A).
   */
  | { mode: 'new'; spotify?: boolean }
  /** Groups only (MAINT-18A): keep the shows separate. Each show keeps its title, including an advertised tour name. */
  | { mode: 'none' }
  /**
   * Artists only (MAINT-18): create the artist with the Spotify profile the administrator chose in review. The name and
   * artwork are what the administrator saw; the server verifies the ID again and stores Spotify's own artwork.
   */
  | { mode: 'spotify'; spotify_id: string; name: string; image_url: string | null }
  /** The same thing as another package entry of the same kind, which is itself created or linked. */
  | { mode: 'same'; ref: string }
  /** Artists only: keep the billed name without an artist record (an unresolved lineup entry). */
  | { mode: 'unlinked' }

export interface EntityState {
  kind: EntityKind
  ref: string
  resolution: Resolution | null
  /** What "Accept suggestions" would choose. */
  suggestion: Resolution | null
  /** Why the administrator must decide, when the resolution is not automatic. */
  note: string | null
}

/** Earlier package entries that look like the same venue, artist or group (offered as "Same as"). */
export function packageTwins(manifest: ImportManifest, kind: EntityKind, ref: string): string[] {
  if (kind === 'venue') {
    const venue = manifest.venues.find((v) => v.ref === ref)!
    return manifest.venues.filter((v) => v.ref !== ref && looseKey(v.name) === looseKey(venue.name) && nameKey(v.city) === nameKey(venue.city)).map((v) => v.ref)
  }
  if (kind === 'artist') {
    const artist = manifest.artists.find((a) => a.ref === ref)!
    return manifest.artists.filter((a) => a.ref !== ref && looseKey(a.name) === looseKey(artist.name)).map((a) => a.ref)
  }
  const group = (manifest.groups ?? []).find((g) => g.ref === ref)!
  return (manifest.groups ?? []).filter((g) => g.ref !== ref && looseKey(g.name) === looseKey(group.name)).map((g) => g.ref)
}

export const NO_MATCH_NOTE = 'No match in Show Tracker. Pick the artist’s Spotify profile, or create the artist without one.'

/**
 * The starting resolution for one package entry. Only a Spotify-ID match is decided automatically; a name match is a
 * suggestion to confirm; a new record is proposed only when nothing similar exists.
 */
export function initialEntityState(manifest: ImportManifest, kind: EntityKind, ref: string, resolved: ResolveResult): EntityState {
  const twins = packageTwins(manifest, kind, ref)
  const earlierTwin = twins.find((twin) => listOf(manifest, kind).findIndex((e) => e.ref === twin) < listOf(manifest, kind).findIndex((e) => e.ref === ref))
  const state = (resolution: Resolution | null, suggestion: Resolution | null, note: string | null): EntityState =>
    ({ kind, ref, resolution, suggestion, note })

  if (kind === 'artist') {
    const artist = manifest.artists.find((a) => a.ref === ref)!
    const { candidates = [], spotify = null } = resolved.artists[ref] ?? {}
    const bySpotify = candidates.find((c) => c.reason === 'spotify')
    if (bySpotify) return state({ mode: 'existing', id: bySpotify.id }, null, null)
    const exact = candidates.filter((c) => c.reason === 'exact')
    if (earlierTwin) {
      const earlier = manifest.artists.find((entry) => entry.ref === earlierTwin)
      if (artist.spotify_id && artist.spotify_id !== earlier?.spotify_id) {
        return state(null, null, 'Another artist in this package has the same name but does not share this Spotify ID. Choose an identity for this entry.')
      }
      return state(null, { mode: 'same', ref: earlierTwin }, 'Another artist in this package has the same name.')
    }
    if (artist.spotify_id) {
      if (candidates.length) {
        return state(null, null, 'This Spotify ID belongs to no artist in Show Tracker, but artists with a similar name exist. Link one of them (it keeps its own details) or create a separate artist.')
      }
      if (spotify?.state === 'verified') return state({ mode: 'new', spotify: true }, null, null)
      if (spotify?.state === 'missing') return state(null, { mode: 'new', spotify: false }, 'Spotify has no artist with this ID. Create the artist without it, or leave the name unlinked.')
      return state(null, { mode: 'new', spotify: true }, 'The Spotify ID could not be checked. Confirm it before creating the artist with it.')
    }
    if (exact.length === 1) return state(null, { mode: 'existing', id: exact[0].id }, 'An artist with this name exists. A matching name is not proof it is the same act: confirm.')
    if (candidates.length) return state(null, null, exact.length ? 'Several artists have this name. Choose one or create a new artist.' : 'Similar artists exist. Choose one or create a new artist.')
    // MAINT-18: no silent "new artist". The administrator picks a Spotify profile, or deliberately creates the artist without one.
    return state(null, null, NO_MATCH_NOTE)
  }

  if (kind === 'group') {
    if (earlierTwin) return state(null, { mode: 'same', ref: earlierTwin }, 'Another group in this package has the same name.')
    return initialGroupState(manifest, ref, resolved.groups[ref] ?? [], state)
  }
  const candidates = resolved.venues[ref] ?? []
  const exact = candidates.filter((c) => c.reason === 'exact')
  if (earlierTwin) return state(null, { mode: 'same', ref: earlierTwin }, 'Another venue in this package has the same name.')
  if (exact.length === 1) return state(null, { mode: 'existing', id: exact[0].id }, 'A venue with this name and city exists: confirm it is the same one.')
  // MAINT-22: another name of exactly one venue in the city is a suggestion to confirm, like an exact name; never automatic.
  const byAlias = candidates.filter((c) => c.reason === 'alias')
  if (exact.length === 0 && byAlias.length === 1) {
    return state(null, { mode: 'existing', id: byAlias[0].id }, `${byAlias[0].name} in this city is also known by this name: confirm it is the same venue.`)
  }
  if (candidates.length) return state(null, null, 'Similar venues exist. Choose one or create a new venue.')
  return state({ mode: 'new' }, null, null)
}

/**
 * MAINT-18A, simplified at owner acceptance. A group that qualifies is proposed (create it, keep the shows separate, or use
 * an existing group); one that does not qualify starts as "no group" and needs no decision. An existing group is offered
 * only where it applies (see `existingGroupApplies`).
 */
function initialGroupState(manifest: ImportManifest, ref: string, candidates: readonly Candidate<ExistingGroup>[],
  state: (resolution: Resolution | null, suggestion: Resolution | null, note: string | null) => EntityState): EntityState {
  const input = manifestGroupInput(manifest, ref)
  const analysis = analyzeGroup(input)
  const usable = applicableGroups(input, candidates)
  const exact = usable.filter((c) => c.reason === 'exact')
  if (exact.length === 1) return state(null, { mode: 'existing', id: exact[0].id }, 'A group with this name exists: confirm it is the same one.')
  if (analysis.qualifies) {
    return usable.length
      ? state(null, null, `${groupProposalNote(analysis)} Similar groups exist: use one, create a new group, or keep the shows separate.`)
      : state(null, { mode: 'new' }, groupProposalNote(analysis))
  }
  return state({ mode: 'none' }, null, groupNoneNote(analysis))
}

function listOf(manifest: ImportManifest, kind: EntityKind): ReadonlyArray<{ ref: string }> {
  return kind === 'venue' ? manifest.venues : kind === 'artist' ? manifest.artists : manifest.groups ?? []
}

export const entityKey = (kind: EntityKind, ref: string) => `${kind}:${ref}`

/** Follows "same as" links to the entry that is actually created or linked; null for a cycle or a dangling link. */
export function canonicalEntity(entities: ReadonlyMap<string, EntityState>, kind: EntityKind, ref: string): EntityState | null {
  let current = entities.get(entityKey(kind, ref))
  for (let hops = 0; current && current.resolution?.mode === 'same'; hops++) {
    if (hops > 20) return null
    current = entities.get(entityKey(kind, current.resolution.ref))
  }
  return current && current.resolution && current.resolution.mode !== 'same' ? current : null
}

/**
 * The package artist that will already be created with this Spotify ID (the package's own verified ID, or another entry's
 * chosen profile), if any. One Spotify profile is one artist: the second entry must use "Same as" instead (MAINT-18).
 */
export function spotifyChoiceConflict(manifest: ImportManifest, entities: ReadonlyMap<string, EntityState>, ref: string, spotifyId: string): string | null {
  for (const artist of manifest.artists) {
    if (artist.ref === ref) continue
    const resolution = entities.get(entityKey('artist', artist.ref))?.resolution
    const holds = resolution?.mode === 'spotify' ? resolution.spotify_id
      : resolution?.mode === 'new' && resolution.spotify ? artist.spotify_id ?? null : null
    if (holds === spotifyId) return artist.ref
  }
  return null
}

/**
 * Artists the administrator may create without a Spotify profile in one deliberate action (MAINT-18, decision 4): still
 * undecided, with no similar Show Tracker artist, no same-name twin in the package and no package Spotify ID. Anything
 * that is a possible identity conflict or a same-name ambiguity is left for its own decision.
 */
export function remainingWithoutSpotify(manifest: ImportManifest, entities: ReadonlyMap<string, EntityState>, resolved: ResolveResult): string[] {
  return manifest.artists.filter((artist) => {
    const state = entities.get(entityKey('artist', artist.ref))
    if (!state || state.resolution || state.suggestion) return false
    if (artist.spotify_id) return false
    if ((resolved.artists[artist.ref]?.candidates ?? []).length > 0) return false
    return packageTwins(manifest, 'artist', artist.ref).length === 0
  }).map((artist) => artist.ref)
}

// ---- Shows ------------------------------------------------------------------------------------------------------------

export interface LineupDraft { artist: string; billing: Billing; billed_name: string }

export interface ShowDraft {
  import_id: string
  title: string
  /** The date and clock at the venue. */
  date: string
  time: string
  /**
   * The package's own date and time while nobody has changed them. A version 1 package is always written in Eastern time (its documented
   * meaning), so `date` and `time` follow from these and the chosen venue (atVenueClock); null once one of them is typed here.
   */
  package_clock: { date: string; time: string } | null
  venue: string
  group: string | null
  lineup: LineupDraft[]
  ticket_url: string
  ticket_provider: string
  notes: string
  /** A poster key: a package path, or `file:<n>` for an image chosen during review; null for none. */
  poster: string | null
  review_flags: string[]
  flags_checked: boolean
  /** Possible duplicates the administrator marked as separate shows: an existing show id or `pkg:<import_id>`. */
  separate: string[]
  selected: boolean
  edited: boolean
}

export function showDraftsFrom(manifest: ImportManifest): ShowDraft[] {
  return manifest.shows.map((show) => ({
    import_id: show.import_id,
    title: show.title,
    date: show.date,
    time: show.time ?? '',
    package_clock: show.time ? { date: show.date, time: show.time } : null,
    venue: show.venue,
    group: show.group ?? null,
    lineup: show.lineup.map((entry) => ({ artist: entry.artist, billing: entry.billing, billed_name: entry.billed_name ?? '' })),
    ticket_url: show.ticket_url ?? '',
    ticket_provider: show.ticket_provider ?? '',
    notes: show.notes ?? '',
    poster: show.poster ?? null,
    review_flags: show.review_flags ?? [],
    flags_checked: false,
    separate: [],
    selected: false,
    edited: false,
  }))
}

/** The show with its package time read on the clock of its venue, as far as the venue is known. Everything the review shows, checks and sends uses this. */
export function atVenueClock(ctx: Pick<ReviewContext, 'manifest' | 'resolved' | 'entities'>, show: ShowDraft): ShowDraft {
  const own = show.package_clock
  if (!own) return show
  const start = bostonToUTC(own.date, own.time)
  if (Number.isNaN(start.getTime())) return { ...show, ...own }
  const { date, time } = showClockOf(start, effectiveVenue(ctx, show.venue).zone)
  return date === show.date && time === show.time ? show : { ...show, date, time }
}

/** The same show after a change: a typed date or time is the venue's clock from then on; any other change leaves the package's time in charge. */
export const changeDraft = (ctx: Pick<ReviewContext, 'manifest' | 'resolved' | 'entities'>, show: ShowDraft, patch: Partial<ShowDraft>): ShowDraft =>
  atVenueClock(ctx, { ...show, ...patch, ...('date' in patch || 'time' in patch ? { package_clock: null } : {}) })

export interface PosterState {
  key: string
  /** Display name: the package path or the chosen file name. */
  name: string
  /** Why it cannot be used; null when usable. */
  problem: string | null
  width: number
  height: number
  bytes: number
}

export type IssueLevel = 'blocked' | 'error' | 'review' | 'warning'
export interface ShowIssue {
  level: IssueLevel
  message: string
  /** The entry matches a show already in Show Tracker. It cannot be created again, but it may be enriched: informational, not an error. */
  existing?: true
}
export type ShowStatus = 'blocked' | 'invalid' | 'review' | 'ready'
export interface DuplicateMatch {
  /** An existing show id, or `pkg:<import_id>` for another show in this package. */
  id: string
  kind: 'confirmed' | 'possible'
  title: string
  date: string
  time: string
  venue: string
  reasons: string[]
  slug?: string | null
}
export interface ShowAssessment {
  status: ShowStatus
  issues: ShowIssue[]
  duplicates: DuplicateMatch[]
  unreviewedDuplicates: number
}

export interface ReviewContext {
  manifest: ImportManifest
  resolved: ResolveResult
  entities: ReadonlyMap<string, EntityState>
  posters: ReadonlyMap<string, PosterState>
  shows: readonly ShowDraft[]
  /** The current time, for the date range rule. */
  now?: Date
}

/** The venue name, city and time zone a show will have, and the venue id when it links an existing venue. */
export function effectiveVenue(ctx: Pick<ReviewContext, 'manifest' | 'resolved' | 'entities'>, ref: string): { id: string | null; name: string; city: string; zone: string | null; resolved: boolean } {
  const entity = canonicalEntity(ctx.entities, 'venue', ref)
  const own = ctx.manifest.venues.find((v) => v.ref === ref)
  if (entity?.resolution?.mode === 'existing') {
    const existingId = entity.resolution.id
    const existing = Object.values(ctx.resolved.venues).flat().find((v) => v.id === existingId)
    return { id: existingId, name: existing?.name ?? own?.name ?? '', city: existing?.city ?? own?.city ?? '', zone: existing?.time_zone ?? null, resolved: true }
  }
  const source = entity ? ctx.manifest.venues.find((v) => v.ref === entity.ref) : own
  return { id: null, name: source?.name ?? '', city: source?.city ?? '', zone: null, resolved: Boolean(entity) }
}

/** The billed name and artist id (when linking an existing identity) of one lineup entry. */
export function effectiveArtist(ctx: Pick<ReviewContext, 'manifest' | 'entities'>, entry: LineupDraft): { id: string | null; name: string; resolved: boolean } {
  const own = ctx.manifest.artists.find((a) => a.ref === entry.artist)
  const name = entry.billed_name.trim() || own?.name || ''
  const entity = canonicalEntity(ctx.entities, 'artist', entry.artist)
  return { id: entity?.resolution?.mode === 'existing' ? entity.resolution.id : null, name, resolved: Boolean(entity) }
}

// ---- Groups (MAINT-18A) ---------------------------------------------------------------------------------------------------
//
// Simplified at owner acceptance (supersedes per-city splitting, partial city grouping and importer cross-city overrides).
// A tour name on a flyer is not a reason to create a group. The importer PROPOSES a group and the administrator approves it:
//   tour      two or more shows, ALL in the same city. Stops in more than one city: no group at all (nothing is split
//             into city groups or partly grouped). A lone stop: no group.
//   festival  two or more days (one group; a single festival day is not grouped)
//   other     two or more shows of a relationship the source states (a lone show is not grouped)
// A group that does not qualify starts as "no group" and needs no decision. Shows in different cities are grouped by hand
// (Add/Edit Show, Group Management), never by the importer. An existing group is never altered.

export interface GroupAnalysis {
  type: 'tour' | 'festival' | 'other'
  name: string
  total: number
  /** The distinct cities of the shows, as written (first spelling of each). */
  cities: string[]
  dates: string[]
  /** A show without a usable city. A tour with one cannot be shown to be in a single city. */
  unknownCity: boolean
  qualifies: boolean
}
export interface GroupInputShow { import_id: string; date: string; city: string }
export interface GroupInput { name: string; type: GroupAnalysis['type']; shows: GroupInputShow[] }

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const shortDate = (date: string) => `${MONTHS[Number(date.slice(5, 7)) - 1] ?? date.slice(5, 7)} ${Number(date.slice(8, 10))}`
const cityKey = (city: string) => cityAttendanceKey({ city: city.trim() })

/** Applies the rule: two or more shows, and for a tour every show in one known city. */
export function analyzeGroup(input: GroupInput): GroupAnalysis {
  const keys = new Set<string>()
  const cities: string[] = []
  let unknownCity = false
  for (const show of input.shows) {
    const key = cityKey(show.city)
    if (!key) { unknownCity = true; continue }
    if (!keys.has(key)) { keys.add(key); cities.push(show.city.trim()) }
  }
  const total = input.shows.length
  const qualifies = total >= 2 && (input.type !== 'tour' || (!unknownCity && keys.size === 1))
  return { type: input.type, name: input.name, total, cities, dates: input.shows.map((show) => show.date), unknownCity, qualifies }
}

const dateList = (analysis: GroupAnalysis) => analysis.dates.slice().sort().map(shortDate).join(', ')

export function groupProposalNote(analysis: GroupAnalysis): string {
  return analysis.type === 'tour'
    ? `Proposed: ${analysis.total} stops in ${analysis.cities[0]} (${dateList(analysis)}).`
    : `Proposed: ${analysis.total} shows (${dateList(analysis)}).`
}

export function groupNoneNote(analysis: GroupAnalysis): string {
  if (analysis.type !== 'tour') return `Not grouped: ${analysis.total <= 1 ? 'only one date' : 'fewer than two shows'}. The name stays in the show title.`
  if (analysis.total <= 1) return `Not grouped: only one stop${analysis.cities[0] ? `, in ${analysis.cities[0]}` : ''}. The tour name stays in the show title.`
  if (analysis.cities.length > 1) return `Not grouped: the stops are in different cities (${analysis.cities.join(', ')}). The tour name stays in the show titles. To group them anyway, use Edit Show after the import.`
  return 'Not grouped: a stop has no city, so the stops cannot be shown to be in one city. The tour name stays in the show titles.'
}

/**
 * Whether an existing group can take these shows. Festival and "other" groups: always (an existing group is the
 * administrator's choice). A tour: only when the package shows and the shows the group already holds are all in one city.
 * Without stored figures (an older resolve response) the group is offered, as before.
 */
export function existingGroupApplies(input: GroupInput, stats: ExistingGroup['stats'] | undefined): boolean {
  if (input.type !== 'tour') return true
  const keys = new Set(input.shows.map((show) => cityKey(show.city) ?? `unknown:${show.import_id}`))
  if (keys.size > 1 || [...keys].some((key) => key.startsWith('unknown:'))) return false
  if (!stats || stats.count === 0) return true
  return stats.cities.every((city) => { const key = cityKey(city); return key !== null && (keys.size === 0 || keys.has(key)) })
}

/** The existing groups offered for a package group: those that apply (see `existingGroupApplies`). */
export function applicableGroups<T extends Candidate<ExistingGroup>>(input: GroupInput, candidates: readonly T[]): T[] {
  return candidates.filter((candidate) => existingGroupApplies(input, candidate.stats))
}

/** The package shows that name a group, as the analysis input; the package's own venue cities (the starting view). */
function manifestGroupInput(manifest: ImportManifest, ref: string): GroupInput {
  const group = (manifest.groups ?? []).find((g) => g.ref === ref)!
  return {
    name: group.name, type: group.type,
    // A same-name twin ref will be merged into this one with "Same as", so its shows count here too.
    shows: manifest.shows.filter((show) => show.group === ref || (show.group && packageTwins(manifest, 'group', ref).includes(show.group))).map((show) => ({ import_id: show.import_id, date: show.date, city: manifest.venues.find((v) => v.ref === show.venue)?.city ?? '' })),
  }
}

/** The current drafts that name a group (following "same as"), with the city each will store. */
export function groupInput(ctx: Pick<ReviewContext, 'manifest' | 'resolved' | 'entities' | 'shows'>, ref: string, selectedOnly: boolean): GroupInput {
  const source = (ctx.manifest.groups ?? []).find((g) => g.ref === ref)!
  return {
    name: source.name, type: source.type,
    shows: ctx.shows.filter((show) => show.group && (selectedOnly ? show.selected : true)
      && (canonicalEntity(ctx.entities, 'group', show.group)?.ref ?? show.group) === ref)
      .map((show) => ({ import_id: show.import_id, date: show.date, city: effectiveVenue(ctx, show.venue).city })),
  }
}

export type PlannedGroupRef = { key: string; id: string } | { key: string; create: { name: string; type: 'tour' | 'festival' | 'other'; description: string | null } }

/**
 * The group a selected show joins in the approved batch, or null for none. An existing group is the administrator's
 * choice and is kept as chosen. A new group is created only while the rule holds for the SELECTED shows: a partial
 * selection never leaves a lone show in a new group, and a tour whose selected stops span cities is not grouped.
 */
export function planGroup(ctx: Pick<ReviewContext, 'manifest' | 'resolved' | 'entities' | 'shows'>, show: ShowDraft): PlannedGroupRef | null {
  if (!show.group) return null
  const entity = canonicalEntity(ctx.entities, 'group', show.group)
  const resolution = entity?.resolution
  if (!entity || !resolution || resolution.mode === 'none') return null
  if (resolution.mode === 'existing') return { key: entity.ref, id: resolution.id }
  if (resolution.mode !== 'new' || !analyzeGroup(groupInput(ctx, entity.ref, true)).qualifies) return null
  const source = (ctx.manifest.groups ?? []).find((g) => g.ref === entity.ref)!
  return { key: entity.ref, create: { name: source.name.trim(), type: source.type, description: source.description?.trim() || null } }
}

interface DuplicateKey { date: string; title: string; time: string; venueId: string | null; venue: string; city: string; artists: Set<string> }

export function duplicateKeyOf(show: { date: string; title: string; time: string; venue_id: string | null; venue: string; city: string; artists: ReadonlyArray<{ name: string; artist_id: string | null }> }): DuplicateKey {
  return {
    date: show.date,
    title: nameKey(show.title),
    time: show.time.trim(),
    venueId: show.venue_id,
    venue: nameKey(show.venue),
    city: nameKey(show.city),
    artists: new Set(show.artists.flatMap((a) => [`n:${nameKey(a.name)}`, ...(a.artist_id ? [`a:${a.artist_id}`] : [])])),
  }
}

/** The duplicate rule (the same as private.import_duplicate_kind in MIG-045). Same date at the venue first. */
export function compareShows(a: DuplicateKey, b: DuplicateKey): { kind: 'confirmed' | 'possible'; reasons: string[] } | null {
  if (a.date !== b.date) return null
  const sameVenue = (a.venueId !== null && a.venueId === b.venueId) || (a.venue !== '' && a.venue === b.venue && a.city === b.city)
  const sameTitle = a.title !== '' && a.title === b.title
  const sharedArtist = [...a.artists].some((key) => b.artists.has(key))
  if (sameVenue && sameTitle && a.time === b.time) return { kind: 'confirmed', reasons: ['same date, venue, title and time'] }
  const reasons = [sameVenue && 'same venue', sameTitle && 'same title', sharedArtist && 'a shared artist'].filter(Boolean) as string[]
  return reasons.length ? { kind: 'possible', reasons: [`same date and ${reasons.join(', ')}`] } : null
}

function draftKey(ctx: ReviewContext, show: ShowDraft): DuplicateKey {
  const venue = effectiveVenue(ctx, show.venue)
  return duplicateKeyOf({
    date: show.date, title: show.title, time: show.time, venue_id: venue.id, venue: venue.name, city: venue.city,
    artists: show.lineup.map((entry) => { const a = effectiveArtist(ctx, entry); return { name: a.name, artist_id: a.id } }),
  })
}

export function assessShow(ctx: ReviewContext, show: ShowDraft): ShowAssessment {
  const issues: ShowIssue[] = []
  const add = (level: IssueLevel, message: string, existing?: true) => issues.push(existing ? { level, message, existing } : { level, message })

  const title = validateTitle(show.title)
  if (!title.isValid) add('error', `Title: ${title.error}.`)
  const date = /^\d{4}-\d{2}-\d{2}$/.test(show.date) && !Number.isNaN(Date.parse(show.date + 'T00:00:00Z'))
    && new Date(show.date + 'T00:00:00Z').toISOString().slice(0, 10) === show.date
    ? validateDate(show.date) : { isValid: false, error: 'Enter a real calendar date' }
  if (!date.isValid) add('error', `Date: ${date.error}.`)
  if (!show.time.trim()) add('error', 'Time: the package gives no start time. Enter it to import this show.')
  else { const time = validateTime(show.time); if (!time.isValid) add('error', `Time: ${time.error}.`) }

  const venue = effectiveVenue(ctx, show.venue)
  if (!venue.resolved) add('review', 'Venue: choose an existing venue or confirm a new one.')
  else {
    const venueText = validateVenue(venue.name)
    if (!venueText.isValid) add('error', `Venue name: ${venueText.error}.`)
    const city = validateCity(venue.city)
    if (!city.isValid) add('error', `City: ${city.error}.`)
  }
  if (show.group && !canonicalEntity(ctx.entities, 'group', show.group)) add('review', 'Group: choose an existing group or confirm a new one.')
  const unresolved = show.lineup.filter((entry) => !effectiveArtist(ctx, entry).resolved).length
  if (unresolved) add('review', `Lineup: ${unresolved === 1 ? 'one artist needs' : `${unresolved} artists need`} a decision.`)
  if (show.lineup.some((entry) => !effectiveArtist(ctx, entry).name)) add('error', 'Lineup: every artist needs a name.')

  const url = validateUrl(show.ticket_url.trim())
  if (!url.isValid) add('error', `Ticket link: ${url.error}.`)
  if (show.ticket_provider && !isTicketProviderKey(show.ticket_provider)) add('error', 'Ticket provider: not a known provider.')
  const notes = validateNotes(show.notes)
  if (!notes.isValid) add('error', `Notes: ${notes.error}.`)

  if (show.poster) {
    const poster = ctx.posters.get(show.poster)
    if (!poster) add('warning', `Poster: ${show.poster} is not in the package. The show imports without a poster unless you choose one.`)
    else if (poster.problem) add('warning', `Poster: ${poster.problem} The show imports without a poster unless you choose another.`)
  }
  if (show.review_flags.length && !show.flags_checked) add('review', 'The package asks you to check this show (see the notes from the package).')

  const duplicates = findDuplicates(ctx, show)
  const confirmed = duplicates.find((d) => d.kind === 'confirmed')
  if (confirmed) {
    if (confirmed.id.startsWith('pkg:')) add('blocked', `Duplicate of ${confirmed.id.slice(4)} in this package.`)
    else add('blocked', 'This show is already in Show Tracker, so it is not created again. Use Match existing to add a poster, ticket link or new artists.', true)
  }
  const unreviewedDuplicates = confirmed ? 0 : duplicates.filter((d) => d.kind === 'possible' && !show.separate.includes(d.id)).length
  if (unreviewedDuplicates) add('review', unreviewedDuplicates === 1 ? 'Possible duplicate: compare and confirm it is a separate show.' : `${unreviewedDuplicates} possible duplicates: compare and confirm.`)

  const status: ShowStatus = issues.some((i) => i.level === 'blocked') ? 'blocked'
    : issues.some((i) => i.level === 'error') ? 'invalid'
    : issues.some((i) => i.level === 'review') ? 'review' : 'ready'
  return { status, issues, duplicates, unreviewedDuplicates }
}

/** Duplicates against existing shows on the same date at the venue and against EARLIER shows of this package. */
export function findDuplicates(ctx: ReviewContext, show: ShowDraft): DuplicateMatch[] {
  const key = draftKey(ctx, show)
  const found: DuplicateMatch[] = []
  for (const existing of ctx.resolved.shows) {
    if (existing.date !== show.date) continue
    const match = compareShows(key, duplicateKeyOf({ ...existing, time: existing.time_local }))
    if (match) found.push({ id: existing.id, kind: match.kind, reasons: match.reasons, title: existing.title, date: existing.date, time: existing.time_local, venue: `${existing.venue}, ${existing.city}`, slug: existing.slug })
  }
  for (const other of ctx.shows) {
    if (other.import_id === show.import_id) break
    if (other.date !== show.date) continue
    const match = compareShows(key, draftKey(ctx, other))
    if (match) {
      const venue = effectiveVenue(ctx, other.venue)
      found.push({ id: `pkg:${other.import_id}`, kind: match.kind, reasons: match.reasons, title: other.title, date: other.date, time: other.time, venue: `${venue.name}, ${venue.city}` })
    }
  }
  return found
}

// ---- Row status -------------------------------------------------------------------------------------------------------

/** True when the create duplicate rule stopped this entry only because it matches a show already in Show Tracker. */
export function matchesExistingShow(assessment: ShowAssessment): boolean {
  return assessment.status === 'blocked' && assessment.issues.some((issue) => issue.existing)
    && !assessment.duplicates.some((duplicate) => duplicate.kind === 'confirmed' && duplicate.id.startsWith('pkg:'))
}

/** What the review has done with an entry's match: nothing yet, a suggestion, an approved update, a no-op or a stale choice. */
export type RowMatchState = 'none' | 'suggested' | 'update' | 'unchanged' | 'recheck'
export type RowStatusTone = 'success' | 'warning' | 'danger' | 'info' | 'neutral'
export interface RowStatus { key: 'new' | 'suggested' | 'existing' | 'update' | 'unchanged' | 'recheck' | 'review' | 'invalid' | 'package-duplicate' | 'blocked'; label: string; tone: RowStatusTone }

/**
 * The one status shown beside a package entry. Error styling is reserved for entries that cannot proceed (invalid
 * data, a duplicate inside the package, or an existing show that cannot be matched); a show that already exists and
 * may be enriched is informational.
 */
export function rowStatus(assessment: ShowAssessment, match: RowMatchState, canMatch: boolean): RowStatus {
  if (match === 'update') return { key: 'update', label: 'Ready to update', tone: 'success' }
  if (match === 'unchanged') return { key: 'unchanged', label: 'Unchanged', tone: 'neutral' }
  if (match === 'recheck') return { key: 'recheck', label: 'Needs review', tone: 'warning' }
  if (assessment.status === 'blocked') {
    if (!matchesExistingShow(assessment)) return { key: 'package-duplicate', label: 'Duplicate in package', tone: 'danger' }
    if (!canMatch) return { key: 'blocked', label: 'Already exists', tone: 'danger' }
    return match === 'suggested' ? { key: 'suggested', label: 'Suggested match', tone: 'info' } : { key: 'existing', label: 'Matches an existing show', tone: 'info' }
  }
  if (assessment.status === 'invalid') return { key: 'invalid', label: 'Invalid', tone: 'danger' }
  if (assessment.status === 'review') return { key: 'review', label: 'Needs review', tone: 'warning' }
  return { key: 'new', label: 'New show', tone: 'success' }
}

// ---- Summary and batch ------------------------------------------------------------------------------------------------

export interface ReviewSummary {
  total: number
  ready: number
  review: number
  invalid: number
  blocked: number
  possibleDuplicates: number
  missingPoster: number
  selected: number
  /** Selected shows that are not ready: the import stays disabled until they are fixed or deselected. */
  unresolvedSelected: number
  skipped: number
  newVenues: string[]
  newArtists: string[]
  /** The new artists that will carry a Spotify profile (the rest are created without one). */
  newSpotifyArtists: string[]
  newGroups: string[]
  /** Selected shows that name a group but join none (title kept), for the summary's "Not grouped" line. */
  notGrouped: string[]
  /** Usable file keys the selected shows reference, before preparing and hashing the bytes. */
  posters: string[]
  unreferencedPosters: string[]
}

export function summarize(ctx: ReviewContext, assessments: ReadonlyMap<string, ShowAssessment>): ReviewSummary {
  const count = (status: ShowStatus) => ctx.shows.filter((s) => assessments.get(s.import_id)?.status === status).length
  const selected = ctx.shows.filter((s) => s.selected)
  const usable = (key: string | null) => Boolean(key && ctx.posters.get(key) && !ctx.posters.get(key)!.problem)
  const posters = new Set<string>()
  for (const show of selected) if (show.poster && usable(show.poster)) posters.add(show.poster)
  const plan = plannedEntities(ctx, selected)
  const referenced = new Set(ctx.shows.map((s) => s.poster))
  return {
    total: ctx.shows.length,
    ready: count('ready'),
    review: count('review'),
    invalid: count('invalid'),
    blocked: count('blocked'),
    possibleDuplicates: ctx.shows.filter((s) => (assessments.get(s.import_id)?.unreviewedDuplicates ?? 0) > 0).length,
    missingPoster: ctx.shows.filter((s) => !usable(s.poster)).length,
    selected: selected.length,
    unresolvedSelected: selected.filter((s) => assessments.get(s.import_id)?.status !== 'ready').length,
    skipped: ctx.shows.length - selected.length,
    newVenues: plan.venues.filter((v) => 'create' in v).map((v) => v.create.name),
    newArtists: plan.artists.filter((a) => 'create' in a).map((a) => a.create.name),
    newSpotifyArtists: plan.artists.flatMap((a) => 'create' in a && a.create.spotify_id ? [a.create.name] : []),
    newGroups: plan.groups.flatMap((g) => 'create' in g ? [g.create.name] : []),
    notGrouped: selected.filter((show) => show.group && canonicalEntity(ctx.entities, 'group', show.group) && !planGroup(ctx, show)).map((show) => show.title),
    posters: [...posters],
    unreferencedPosters: [...ctx.posters.keys()].filter((key) => !key.startsWith('file:') && !referenced.has(key)),
  }
}

export type PlannedVenue = { key: string } & ({ id: string } | { create: { name: string; city: string; address: string | null } })
export type PlannedArtist = { key: string } & ({ id: string } | { create: { name: string; disambiguation: string | null; spotify_id: string | null } })
export type PlannedGroup = PlannedGroupRef

/** The venues, artists and groups the given shows need, after following "same as" links; unlinked artists need none. */
export function plannedEntities(ctx: Pick<ReviewContext, 'manifest' | 'entities'> & Partial<Pick<ReviewContext, 'resolved' | 'shows'>>, shows: readonly ShowDraft[], additions: readonly LineupDraft[] = []) {
  // Groups are judged on the selected shows (MAINT-18A); `shows` here is that selection.
  const groupContext = { manifest: ctx.manifest, entities: ctx.entities, resolved: ctx.resolved ?? { venues: {}, artists: {}, groups: {}, shows: [] }, shows: shows.map((show) => ({ ...show, selected: true })) }
  const venues = new Map<string, PlannedVenue>()
  const artists = new Map<string, PlannedArtist>()
  const groups = new Map<string, PlannedGroup>()
  for (const show of shows) {
    const venue = canonicalEntity(ctx.entities, 'venue', show.venue)
    if (venue && !venues.has(venue.ref)) {
      const source = ctx.manifest.venues.find((v) => v.ref === venue.ref)!
      venues.set(venue.ref, venue.resolution!.mode === 'existing' ? { key: venue.ref, id: venue.resolution!.id }
        : { key: venue.ref, create: { name: source.name.trim(), city: source.city.trim(), address: source.address?.trim() || null } })
    }
    const group = planGroup(groupContext, show)
    if (group && !groups.has(group.key)) groups.set(group.key, group)
  }
  for (const entry of [...shows.flatMap((show) => show.lineup), ...additions]) {
      const artist = canonicalEntity(ctx.entities, 'artist', entry.artist)
      if (!artist || artist.resolution!.mode === 'unlinked' || artists.has(artist.ref)) continue
      const source = ctx.manifest.artists.find((a) => a.ref === artist.ref)!
      const resolution = artist.resolution!
      artists.set(artist.ref, resolution.mode === 'existing' ? { key: artist.ref, id: resolution.id }
        : { key: artist.ref, create: { name: source.name.trim(), disambiguation: source.disambiguation?.trim() || null,
          spotify_id: resolution.mode === 'spotify' ? resolution.spotify_id
            : resolution.mode === 'new' && resolution.spotify && source.spotify_id ? source.spotify_id : null } })
  }
  return { venues: [...venues.values()], artists: [...artists.values()], groups: [...groups.values()] }
}

export interface BatchShow {
  import_id: string
  title: string
  date: string
  time: string
  /** The venue's zone the reviewed date and time are in; the server refuses the import when the venue has another one by then. */
  zone: string | null
  venue: string
  group: string | null
  ticket_url: string | null
  ticket_provider: string | null
  notes: string | null
  /** SHA-256 of the poster bytes uploaded for this operation; null for none. */
  poster: string | null
  lineup: Array<{ artist: string | null; name: string; position: 'Headliner' | 'Support' | 'Local' }>
  separate: string[]
}
export interface BatchUpdate {
  import_id: string
  id: string
  date: string
  match: Pick<ExistingShow, 'title' | 'time_local' | 'venue' | 'city' | 'venue_id'>
    & Pick<NonNullable<ExistingShow['enrichment']>, 'date_time' | 'series_id'>
  revision: number
  expected: { ticket_url?: string | null; ticket_provider?: string | null; poster_url?: string | null }
  patch: { ticket_url?: string; ticket_provider?: string }
  poster: string | null
  lineup: Array<BatchShow['lineup'][number] & { distinct?: boolean }>
}
export interface ImportBatch { venues: PlannedVenue[]; artists: PlannedArtist[]; groups: PlannedGroup[]; shows: BatchShow[]; updates?: BatchUpdate[] }

/** The approved batch: the selected shows (all must be ready) with the entities they need. */
export function buildBatch(ctx: ReviewContext, posterHashes: ReadonlyMap<string, string>): ImportBatch {
  const selected = ctx.shows.filter((s) => s.selected)
  const plan = plannedEntities(ctx, selected)
  return {
    ...plan,
    shows: selected.map((show) => ({
      import_id: show.import_id,
      title: show.title.trim(),
      date: show.date,
      time: show.time.trim(),
      zone: effectiveVenue(ctx, show.venue).zone,
      venue: canonicalEntity(ctx.entities, 'venue', show.venue)!.ref,
      group: planGroup(ctx, show)?.key ?? null,
      ticket_url: show.ticket_url.trim() || null,
      ticket_provider: show.ticket_provider || null,
      notes: show.notes.trim() || null,
      poster: show.poster ? posterHashes.get(show.poster) ?? null : null,
      lineup: show.lineup.map((entry) => {
        const artist = canonicalEntity(ctx.entities, 'artist', entry.artist)!
        return { artist: artist.resolution!.mode === 'unlinked' ? null : artist.ref, name: effectiveArtist(ctx, entry).name, position: BILLING_POSITION[entry.billing] }
      }),
      separate: show.separate,
    })),
  }
}
