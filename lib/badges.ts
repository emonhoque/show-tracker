// ---------------------------------------------------------------------------
// Achievement evaluation and persistence (MAINT-12). Definitions live in lib/achievements/catalogue.ts, the rules in
// lib/achievements/rules.ts and presentation in lib/achievements/present.ts; this module reads a member's data, asks
// the rules what they qualify for and records the editions they do not hold yet.
//
// Calendar rules: every date, month, year and weekday of a show is the one at its venue (lib/show-calendar.ts, FT-0404).
// Attendance is a past show with a Going RSVP (lib/attendance.ts).
//
// Permanence (B-47, DEC-118): evaluation only inserts. The one exception (MAINT-09) is the member's own artist
// selection, which removes the artist-dependent awards only the old selection supported, in the same transaction
// (public.save_attendance_selection). This module computes which; it never deletes.
//
// Editions: an edition (lineage and scope year) is held when any version of it is held, so a year with a superseded
// award never receives the new version as well. public.award_badges (MIG-040) enforces the same at the writer, drops
// retired and superseded keys and keys of missing or archived secret definitions, and checks the badge input epoch.
//
// Historical reconciliation (Bundle 2, DEC-358): V1 awards are never imported. When approved historical identities are
// claimed, this same evaluator recomputes every achievement from the member's complete history (reconcile.ts drives it).
// A new award the member would not hold from records made in V2 alone is history: it is recorded with origin 'backfill',
// so it is never announced; every other new award is live and announced as usual (lib/achievements/history.ts).
//
// Privilege (E3, DEC-137): evaluation reads attendance and merch across members and writes through award_badges, which
// only the service role may execute, so it keeps the secret-key client. The client is created lazily and never
// exported; every entry point is reached only after the caller verified the session (the member's own id) or an
// operator (backfill).
// ---------------------------------------------------------------------------

import type { SupabaseClient } from '@supabase/supabase-js'
import { createSupabaseAdminClient } from '@/lib/supabase/admin'
import { artistKey, artistsAtShow, entriesSeen, type Selections } from '@/lib/artist-attendance'
import { bySlot, idChunks, joinedSelections, LINEUP_COLUMNS, OWN_PICKS, readAll, logStatisticsError, type JoinedPicks, type StatisticsLineupRow } from '@/lib/statistics-read'
import { isAhead, tookPlace } from '@/lib/attendance'
import { goesAhead, type LifecycleStatus } from '@/lib/show-lifecycle'
import { appYear, showDay } from '@/lib/show-calendar'
import { venueAttendanceKey } from '@/lib/entities'
import { cityIdentity, countedCountry } from '@/lib/place-identity'
import { awardsToWrite, datesToCheck, type BadgeHold } from '@/lib/achievements/holds'
import { readShow, type DateReading } from '@/lib/venue-dates/reading'
import { ARTIST_DEPENDENT_KEYS, DEFINITIONS, keyStatus, secretDisplay, secretTwinKey } from '@/lib/achievements/catalogue'
import {
  progressFigures, qualifications, type ProgressFigures, type Qualification, type RuleGroup, type RuleInput, type RuleMerch,
  type RuleSecret, type RuleShow,
} from '@/lib/achievements/rules'
import {
  approvedLinks, goingPeople, type GoingRow, type IdentityMappingRow, type InvitationRow, type LegacyIdentityRow,
} from '@/lib/achievements/going'
import { doubleCountedAwards, editionId, retrospectiveEditions } from '@/lib/achievements/history'
import {
  CORRECTION_BATCH, dateCorrections, dateDifferences, datedRecordsOnly, ruleOf, type DateCorrection, type HeldAward,
} from '@/lib/achievements/corrections'
import { toAwards, type Award, type AwardRow, type SecretInfo } from '@/lib/achievements/present'
import { currentQualifyingRecords, type QualifyingRecords } from '@/lib/achievements/qualifying'
import type { SecretArtwork } from '@/lib/achievements/image'
import { createRecentEvaluations } from '@/lib/achievements/recent-evaluation'

// One client per use: a service-role client is never cached at module level (DR-142, AGENT-RULES §7).
const db = () => createSupabaseAdminClient()

/** What started an evaluation; recorded in award metadata and used by notifications (§10). */
export type AwardOrigin = 'badges' | 'home' | 'recap' | 'rsvp' | 'selection' | 'merch' | 'backfill'

export interface UnlockedBadge {
  badge_key: string
  scope_year: number | null
  unlocked_at: string
  metadata: Record<string, unknown> | null
}

// ---------------------------------------------------------------------------
// Reading
// ---------------------------------------------------------------------------

interface ShowRow {
  id: string
  date_time: string
  lifecycle_status: LifecycleStatus | null
  time_local: string | null
  venue: string | null
  city: string | null
  venue_id: string | null
  series_id: string | null
  /** The member's own Going RSVP. A non-null `name` is a legacy name: the RSVP was carried over by an identity claim. */
  own: Array<{ status: string; name: string | null }>
  /** Joined by the read that finds the shows: the lineup with its artists' Spotify ids, the venue, everyone Going, the group's days. */
  lineup: Array<StatisticsLineupRow & { identity: { spotify_id: string | null } | null }> | null
  place: VenuePlace | null
  going: Array<Omit<GoingRow, 'show_id'>> | null
  group: { id: string; type: string | null; days: Array<{ id: string; date_time: string; lifecycle_status: LifecycleStatus | null; venue_id: string | null; place: { time_zone: string | null } | null }> | null } | null
  /** The member's own artist selection there. */
  picks: JoinedPicks
}

/**
 * Shows with a stored start before `until` (now, or later for a preview in which a planned show becomes past) with the member's Going RSVP. A show in the recycling bin (FT-0304) is removed: this
 * client bypasses row-level security, so the filter is explicit. Earned awards are never revoked by it (DR-203). Postponed and cancelled shows
 * are read with their status and left out by `attendanceOf`, because a preview may ask what it means that one takes place after all.
 */
async function fetchAttendedShowRows(userId: string, until: Date): Promise<ShowRow[]> {
  const read = (place: string, day: string) => readAll<ShowRow>((from, to) => db().from('shows')
    .select(`id, date_time, lifecycle_status, time_local, venue, city, venue_id, series_id, own:rsvps!inner(status, name), going:rsvps(id, user_id, name), place:venues(${place}), group:show_series(id, type, days:shows(id, date_time, lifecycle_status, venue_id${day})), lineup:show_lineup(${LINEUP_COLUMNS}, identity:artists(spotify_id)), ${OWN_PICKS}`, { count: 'exact' })
    .eq('own.user_id', userId).eq('picks.user_id', userId).eq('own.status', 'going').eq('going.status', 'going').is('group.days.recycled_at', null)
    .lt('date_time', until.toISOString()).is('recycled_at', null)
    .order('date_time').order('id').range(from, to).overrideTypes<ShowRow[], { merge: false }>(), (row) => row.id)
  try {
    return await read('id, city, region, country, time_zone', ', place:venues(time_zone)')
  } catch (error) {
    // The administrator-set region and country are MIG-094's. Badge evaluation is on the critical path of every account, so a
    // database that has not been migrated yet is read without them (a bare city text then), never failed.
    const code = (error as { cause?: { code?: string } })?.cause?.code ?? (error as { code?: string })?.code
    if (code !== '42703' && code !== 'PGRST204' && code !== '42501') throw error
    return read('id, city', '')
  }
}

type VenuePlace = { id: string; city: string | null; region?: string | null; country?: string | null; time_zone?: string | null }

/**
 * Every live show of the attended shows' groups (all members), for festival completeness: dates and whether any is still to come. A cancelled
 * day is no day of the festival. A postponed one is still to come, so nothing is complete before it has taken place or is called off.
 */
function groupsOf(rows: readonly ShowRow[], now: Date, reading?: DateReading): Map<string, RuleGroup & { type: string | null }> {
  return new Map(rows.flatMap(({ group }) => {
    if (!group) return []
    const days = (group.type === 'festival' ? group.days ?? [] : []).map((day) => readShow(day, reading))
    return [[group.id, {
      type: group.type,
      dates: [...new Set(days.filter(goesAhead).sort((a, b) => (a.id < b.id ? -1 : 1)).map((show) => showDay(show.date_time, show.place?.time_zone)))],
      hasFuture: days.some((show) => show.lifecycle_status === 'postponed' || isAhead(show, now)),
    }] as const]
  }))
}

/** How the attended shows are counted for one evaluation. The default is what the member sees. */
interface AttendanceView {
  /** Count every linked identity as a separate person (the counterfactual of `doubleCountedAwards`). */
  separate?: boolean
  /** Leave out shows whose RSVP was carried over from a legacy identity: the records made in V2 alone. */
  nativeOnly?: boolean
  /** Keep only shows whose RSVP was carried over from a legacy identity: the historical records alone. */
  historyOnly?: boolean
}

interface Attendance {
  /** The attended shows as the rules see them, for a given set of the member's artist selections. */
  shows: (selections: Selections, view?: AttendanceView) => RuleShow[]
  /** The member's stored artist selections at the attended shows. */
  selections: Selections
  groups: Map<string, RuleGroup>
  /** Attended shows whose Going RSVP came from a claimed legacy identity. */
  legacyShows: ReadonlySet<string>
  /**
   * Linked identities (claimed, or approved on an invitation an account used) with a Going RSVP of their own at an attended
   * show. Where such an RSVP sits beside an RSVP of the account it resolves to, one person is counted twice until the link
   * is verified; these are the identities a reconciliation archives against.
   */
  linkedIdentities: ReadonlySet<string>
}

type AttendanceRecords = [rows: ShowRow[], links: Awaited<ReturnType<typeof fetchIdentityLinks>>]
const fetchAttendanceRecords = (userId: string, until: Date): Promise<AttendanceRecords> => Promise.all([fetchAttendedShowRows(userId, until), fetchIdentityLinks()])
const fetchAttendance = async (userId: string, now: Date) => attendanceOf(await fetchAttendanceRecords(userId, now), userId, now)

/** The records as the rules see them. `reading` counts them with other zones or start times (lib/venue-dates/reading.ts). */
function attendanceOf([stored, links]: AttendanceRecords, userId: string, now: Date, reading?: DateReading): Attendance {
  const rows = stored.map((row) => readShow(row, reading, userId)).filter((show) => tookPlace(show, now))
  const shownIds = new Set(rows.map((show) => show.id))
  const groups = groupsOf(rows, now, reading)
  const lineups = new Map(rows.map((show) => [show.id, [...(show.lineup ?? [])].sort(bySlot)]))
  const spotifyIds = new Map(rows.flatMap((show) => (show.lineup ?? []).flatMap((entry) => {
    if (entry.artist_id && !entry.identity) throw new Error('Incomplete artist identities')
    return entry.artist_id ? [[entry.artist_id, entry.identity!.spotify_id] as const] : []
  })))
  const goingRows = rows.flatMap((show) => (show.going ?? []).map((row): GoingRow => ({ ...row, show_id: show.id }))).sort((a, b) => (a.id < b.id ? -1 : 1))
  const names = new Set(goingRows.flatMap((row) => (!row.user_id && row.name ? [row.name] : [])))
  const goingInputs = { rows: goingRows, identities: links.identities.filter((identity) => names.has(identity.legacy_name)), approved: links.approved }
  const identityByName = new Map(goingInputs.identities.map((identity) => [identity.legacy_name, identity]))
  const linkedIdentities = new Set(goingInputs.rows.flatMap((row) => {
    const identity = !row.user_id && row.name ? identityByName.get(row.name) : undefined
    return identity && (identity.user_id || goingInputs.approved.has(identity.id)) && shownIds.has(row.show_id) ? [identity.id] : []
  }))
  const legacyShows = new Set(rows.filter((show) => show.own.some((rsvp) => rsvp.name !== null)).map((show) => show.id))
  return {
    groups,
    selections: joinedSelections(rows),
    legacyShows,
    linkedIdentities,
    shows: (selections, view = {}) => {
      const going = goingPeople(goingInputs.rows, goingInputs.identities, { approved: goingInputs.approved, separate: view.separate })
      return rows.filter((show) => !(view.nativeOnly && legacyShows.has(show.id)) && !(view.historyOnly && !legacyShows.has(show.id))).map((show): RuleShow => {
      const group = show.series_id ? groups.get(show.series_id) : undefined
      const venue = show.place ?? undefined
      const city = venue?.city
      // The one city identity of Goals and the Passport (WS-J, DEC-747): the venue's own region and country, or a state in the text.
      // A placeholder instead of a venue has no city, as in the Passport (DEC-920).
      const venueKey = venueAttendanceKey(show)
      const place = venueKey ? cityIdentity({ city: city?.trim() ? city : show.city, region: venue?.region, country: venue?.country }) : null
      return {
        id: show.id,
        startsAt: show.date_time,
        date: showDay(show.date_time, show.place?.time_zone),
        time: show.time_local,
        venueKey,
        venueId: show.venue_id,
        venueName: show.venue,
        cityKey: place?.key ?? null,
        cityName: city?.trim() || show.city?.trim(),
        countryKey: countedCountry(venue),
        groupId: show.series_id,
        groupType: group?.type ?? null,
        artists: artistsAtShow(entriesSeen(lineups.get(show.id) ?? [], selections.get(show.id))).map((artist) => ({
          ...artist, spotifyId: artist.artistId ? spotifyIds.get(artist.artistId) ?? null : null,
        })),
        going: new Set([userId, ...(going.get(show.id)?.people ?? [])]),
        unnamedGoing: going.get(show.id)?.unnamed ?? 0,
      }
      })
    },
  }
}

/**
 * What counting the people Going to each show needs beside their RSVPs (MAINT-15 D3, B-90): the pinned identities of those without an
 * account, and the administrator-approved mappings of the unclaimed ones to an invitation an account used (B-90 req. 1 and 2). One
 * read of the V1 names, a closed list, so it needs nothing from the shows and is asked beside them. The counting itself is
 * `goingPeople`, run per view so a counterfactual evaluation reads nothing twice.
 */
async function fetchIdentityLinks() {
  type Row = LegacyIdentityRow & { mappings: Array<IdentityMappingRow & { invitation: InvitationRow | null }> | null }
  const rows = await readAll<Row>((from, to) => db().from('legacy_identities')
    .select('id, legacy_name, user_id, mappings:invitation_legacy_identities(legacy_identity_id, invitation_id, invitation:invitations(id, used_by, revoked_at))', { count: 'exact' })
    .order('id').range(from, to).overrideTypes<Row[], { merge: false }>(), (row) => row.id)
  const mappings = rows.flatMap((row) => (row.user_id ? [] : row.mappings ?? []))
  return {
    identities: rows.map(({ id, legacy_name, user_id }): LegacyIdentityRow => ({ id, legacy_name, user_id })),
    approved: approvedLinks(mappings, [...new Map(mappings.flatMap(({ invitation }) => (invitation ? [[invitation.id, invitation] as const] : []))).values()]),
  }
}

/** Merchandise as the rules see it; `legacy` marks an item carried over from a claimed legacy identity. */
type OwnedMerch = RuleMerch & { legacy: boolean }

async function fetchMerch(userId: string): Promise<OwnedMerch[]> {
  type MerchRow = {
    id: string; artist_name: string | null; artist_id: string | null; is_signed: boolean; is_limited_edition: boolean
    is_custom: boolean; purchase_date: string | null; legacy_user_name: string | null; artists: { spotify_id: string | null } | null
  }
  const rows = await readAll<MerchRow>((from, to) => db().from('merch_items')
    .select('id, artist_name, artist_id, is_signed, is_limited_edition, is_custom, purchase_date, legacy_user_name, artists(spotify_id)', { count: 'exact' })
    .eq('user_id', userId).order('id').range(from, to)
    .overrideTypes<MerchRow[], { merge: false }>(), (row) => row.id)
  return rows.map((row) => ({
    legacy: row.legacy_user_name !== null,
    id: row.id,
    artistKey: artistKey({ artist_id: row.artist_id, billed_name: row.artist_name ?? '' }),
    artistId: row.artist_id,
    artistName: row.artist_name,
    spotifyId: row.artists?.spotify_id ?? null,
    signed: row.is_signed,
    limited: row.is_limited_edition,
    custom: row.is_custom,
    purchaseDate: row.purchase_date && /^\d{4}-\d{2}-\d{2}/.test(row.purchase_date) ? row.purchase_date.slice(0, 10) : null,
  }))
}

async function fetchUnlockedBadges(userId: string): Promise<UnlockedBadge[]> {
  return readAll<UnlockedBadge>((from, to) => db().from('user_badges')
    .select('badge_key, scope_year, unlocked_at, metadata', { count: 'exact' }).eq('user_id', userId)
    .order('badge_key').order('scope_year', { nullsFirst: true }).range(from, to),
  (row) => `${row.badge_key}|${row.scope_year ?? ''}`)
}

/** A curated secret achievement (administered at /profile/settings/admin/badges). Service-role only. */
export interface SecretArtistBadge {
  key: string
  spotify_id: string
  name: string
  description: string
  image_url: string | null
  scope: 'lifetime' | 'year'
  archived_at: string | null
}

export async function fetchSecretArtistBadges(): Promise<SecretArtistBadge[]> {
  return readAll<SecretArtistBadge>((from, to) => db().from('secret_badge_definitions')
    .select('key, spotify_id, name, description, image_url, scope, archived_at', { count: 'exact' })
    .order('key').range(from, to), (row) => row.key)
}

type SecretArtDefinition = Pick<SecretArtistBadge, 'key' | 'spotify_id' | 'image_url'>

async function readSecretPhotos(supabase: SupabaseClient, definitions: readonly SecretArtDefinition[]) {
  const photos = new Map<string, string>()
  const spotifyIds = [...new Set(definitions.map((definition) => definition.spotify_id))]
  try {
    for (const ids of idChunks(spotifyIds)) {
      const rows = await readAll<{ spotify_id: string; image_url: string | null }>((from, to) => supabase.from('artists')
        .select('spotify_id, image_url', { count: 'exact' }).in('spotify_id', ids)
        .order('spotify_id').range(from, to), (row) => row.spotify_id)
      for (const row of rows) if (row.image_url) photos.set(row.spotify_id, row.image_url)
    }
  } catch (error) {
    logStatisticsError('earned secret photos', error)
  }
  return photos
}

function secretArtwork(
  kind: SecretArtwork['kind'], definition: SecretArtDefinition | undefined,
  photos: ReadonlyMap<string, string>, legacyUrl?: string | null,
): SecretArtwork {
  return { kind, customUrl: definition?.image_url, photoUrl: definition && photos.get(definition.spotify_id),
    legacyUrl: legacyUrl === definition?.image_url ? null : legacyUrl }
}

/**
 * Enrich the earned rows returned by member_badges or claim_badge_notifications on the caller's session.
 * The badge service reads its private definition registry only for those projected keys. Artist photos
 * are read under the viewer's RLS. The result carries artwork only, with no identity or evidence fields added.
 */
export async function enrichEarnedSecretArtwork(supabase: SupabaseClient, rows: AwardRow[]): Promise<AwardRow[]> {
  const definitionKey = (row: AwardRow) => row.secret_kind === 'merch'
    ? row.badge_key.replace(/^secret_merch_/, 'secret_') : row.badge_key
  const keys = [...new Set(rows.filter((row) => row.secret_kind && row.secret_name).map(definitionKey))]
  if (!keys.length) return rows
  try {
    const definitions = new Map<string, SecretArtDefinition>()
    for (const chunk of idChunks(keys)) {
      const found = await readAll<SecretArtDefinition>((from, to) => db().from('secret_badge_definitions')
        .select('key, spotify_id, image_url', { count: 'exact' }).in('key', chunk)
        .order('key').range(from, to), (row) => row.key)
      for (const definition of found) definitions.set(definition.key, definition)
    }
    const photos = await readSecretPhotos(supabase, [...definitions.values()])
    return rows.map((row) => row.secret_kind && row.secret_name
      ? { ...row, secret_artwork: secretArtwork(row.secret_kind, definitions.get(definitionKey(row)), photos, row.secret_image_url) }
      : row)
  } catch (error) {
    logStatisticsError('earned secret artwork', error)
    return rows
  }
}

/** What waits for a decision for this member (MIG-127). Before that migration nothing can be held. */
async function fetchBadgeHolds(userId: string): Promise<BadgeHold[]> {
  const { data, error } = await db().rpc('badge_holds_of', { p_user: userId })
  if (error?.code === 'PGRST202' || error?.code === '42883') return []
  if (error || !Array.isArray(data)) throw new Error('Could not read held badges', { cause: error })
  return data as BadgeHold[]
}

/** Read before any badge inputs. PostgreSQL validates it under the writer lock. */
export async function readBadgeInputEpoch(): Promise<string> {
  const { data, error } = await db().rpc('read_badge_input_epoch')
  if (error || typeof data !== 'string') throw new Error('Could not read badge eligibility version', { cause: error })
  return data
}

// ---------------------------------------------------------------------------
// Editions
// ---------------------------------------------------------------------------

/** The edition a stored key belongs to: lineage (registry) or the key itself (secrets), and the scope year. */
export function editionOf(key: string, scopeYear: number | null): string {
  return `${DEFINITIONS[key]?.lineage ?? key}|${scopeYear ?? ''}`
}

const ruleSecrets = (definitions: readonly SecretArtistBadge[]): RuleSecret[] =>
  definitions.map((d) => ({ key: d.key, spotifyId: d.spotify_id, scope: d.scope }))

/** What the member qualifies for now and does not hold, limited to active keys and the requested years. */
function newAwards(all: readonly Qualification[], held: readonly UnlockedBadge[], years: readonly number[] | undefined): Qualification[] {
  const heldEditions = new Set(held.map((row) => editionOf(row.badge_key, row.scope_year)))
  return all.filter((q) => {
    const status = keyStatus(q.key)
    if (status !== 'active' && status !== 'secret') return false
    if (q.scopeYear !== null && years && !years.includes(q.scopeYear)) return false
    return !heldEditions.has(editionOf(q.key, q.scopeYear))
  })
}

function metadataFor(q: Qualification, origin: AwardOrigin, secret: SecretArtistBadge | undefined, artistName: string | null) {
  return {
    v: 1,
    achievedOn: q.achievedOn,
    evidence: q.evidence,
    rule: ruleOf(q.key),
    origin,
    // Secret awards keep their existing display fields (MIG-031 projects image_url).
    ...(secret ? { artist_name: artistName, spotify_id: secret.spotify_id, image_url: secret.image_url ?? null } : {}),
  }
}

// ---------------------------------------------------------------------------
// Evaluation
// ---------------------------------------------------------------------------

/**
 * Inserts newly earned awards in one call. Returns false, having written nothing, when any badge input changed after
 * `epoch` was read, so the caller evaluates again.
 */
async function persist(userId: string, epoch: string, awards: ReadonlyArray<{ badge_key: string; scope_year: number | null; metadata: object }>) {
  if (awards.length === 0) return true
  const { data, error } = await db().rpc('award_badges', { p_user: userId, p_badge_epoch: epoch, p_awards: awards })
  if (error?.code === '40001' || error?.code === '40P01') return false
  if (error) throw new Error('Could not persist badges', { cause: error })
  return data === true
}

/**
 * Writes a first achieved date to held awards without one (MAINT-15 D4, MIG-042) under the same epoch. Each write moves the epoch,
 * so this returns the epoch to award with next; null when an input changed and nothing was written (evaluate again).
 * Before MIG-042 is applied the function does not exist: dates are then left as they are and awarding goes on.
 */
async function correctDates(userId: string, epoch: string, corrections: readonly DateCorrection[]): Promise<string | null> {
  let current = epoch
  for (let start = 0; start < corrections.length; start += CORRECTION_BATCH) {
    const { data, error } = await db().rpc('correct_badge_dates', {
      p_user: userId, p_badge_epoch: current, p_corrections: corrections.slice(start, start + CORRECTION_BATCH),
    })
    if (error?.code === 'PGRST202' || error?.code === '42883') {
      logStatisticsError('badge date corrections unavailable', error)
      return current
    }
    if (error?.code === '40001' || error?.code === '40P01') return null
    if (error) throw new Error('Could not correct badge dates', { cause: error })
    if (typeof data !== 'string') return null
    current = data
  }
  return current
}

/**
 * Moves awards earned only through a double count out of the active collection (MIG-055, B-90 requirement 6). Only the
 * archive function may do it, only for counting-dependent keys, only for identities with a verified link, under the same
 * epoch. Returns the epoch to continue with; null when an input changed and nothing was written (evaluate again). Before
 * MIG-055 is applied the function does not exist: nothing is archived and awarding goes on.
 */
async function archiveDoubleCounted(userId: string, epoch: string, awards: readonly HeldAward[], identityIds: readonly string[]): Promise<string | null> {
  if (awards.length === 0) return epoch
  const { data, error } = await db().rpc('archive_double_counted_badges', {
    p_user: userId, p_badge_epoch: epoch, p_identity_ids: identityIds,
    p_items: awards.map((row) => ({ badge_key: row.badge_key, scope_year: row.scope_year })),
  })
  if (error?.code === 'PGRST202' || error?.code === '42883') {
    logStatisticsError('double-count archive unavailable', error)
    return epoch
  }
  if (error?.code === '40001' || error?.code === '40P01') return null
  if (error) throw new Error('Could not archive double-counted badges', { cause: error })
  return typeof data === 'string' ? data : null
}

/** Options of a historical reconciliation run (lib/achievements/reconcile.ts). Ordinary evaluations pass none. */
export interface EvaluateOptions {
  /**
   * Archive the awards the member holds only because an account and its own verified identity were counted as two people
   * (B-90 requirement 6). The run never joins, and is never joined by, another evaluation.
   */
  archiveDoubleCounts?: boolean
  /** Something to wait for before anything is written, while the reading goes on; true when it may have changed awards (a pending reconciliation, app/api/badges). */
  after?: Promise<boolean>
}

/**
 * The member's records an evaluation read, at its `now`. getOwnAchievements reuses them for the progress details of the same
 * moment instead of reading them again; they never change by recording an award.
 */
export interface EvaluatedInputs {
  now: Date
  attendance: Attendance
  merch: OwnedMerch[]
  secrets: SecretArtistBadge[]
  /** The stored awards, only when the evaluation left them as it read them. */
  held: UnlockedBadge[] | null
}

interface Evaluation { granted: string[]; inputs: EvaluatedInputs }

async function evaluateOnce(userId: string, years: number[] | undefined, now: Date, origin: AwardOrigin, options: EvaluateOptions = {}): Promise<Evaluation | null> {
  const epoch = await readBadgeInputEpoch()
  const [attendance, held, secrets, merch, holds] = await Promise.all([
    fetchAttendance(userId, now),
    fetchUnlockedBadges(userId),
    fetchSecretArtistBadges(),
    fetchMerch(userId),
    fetchBadgeHolds(userId),
  ])
  const awardsMoved = await options.after
  const active = secrets.filter((secret) => !secret.archived_at)
  const { selections } = attendance
  const shows = attendance.shows(selections)
  const input: RuleInput = { userId, shows, groups: attendance.groups, merch, secrets: ruleSecrets(active) }
  const all = qualifications(input)
  // History (DEC-362): what the carried-over records alone earn and the member's V2 records alone do not. An award that needed a
  // V2 record to complete it is a live achievement even when carried-over records contribute (null: no carried-over record).
  const hasHistory = attendance.legacyShows.size > 0 || merch.some((item) => item.legacy)
  const historyOnly = hasHistory
    ? retrospectiveEditions(
      qualifications({ ...input, shows: attendance.shows(selections, { historyOnly: true }), merch: merch.filter((item) => item.legacy) }),
      qualifications({ ...input, shows: attendance.shows(selections, { nativeOnly: true }), merch: merch.filter((item) => !item.legacy) }))
    : new Set<string>()
  // Dates first (they never create a row or a notification), then new awards under the epoch the corrections left.
  // An award that has a date keeps it (lib/achievements/corrections.ts); only one without gets its first.
  const context = { secrets: new Set(active.flatMap((secret) => [secret.key, secretTwinKey(secret.key)])) }
  const corrections = dateCorrections(all, datesToCheck(held, holds), context)
  let awardEpoch = await correctDates(userId, epoch, corrections)
  if (awardEpoch === null) return null
  if (options.archiveDoubleCounts && attendance.linkedIdentities.size > 0) {
    // What was counted before any link was verified: every identity a separate person. Evidence is complete here: every
    // read above succeeded, so a failed or partial read can never archive anything.
    const unlinked = qualifications({ ...input, shows: attendance.shows(selections, { separate: true }) })
    awardEpoch = await archiveDoubleCounted(userId, awardEpoch, doubleCountedAwards(held, all, unlinked), [...attendance.linkedIdentities])
    if (awardEpoch === null) return null
  }
  const awards = awardsToWrite(newAwards(all, held, years), holds, (moved) => qualifications({ ...input, shows: shows.filter((show) => !moved.has(show.id)) }))
  const secretByKey = new Map(active.flatMap((secret) => [[secret.key, secret], [secretTwinKey(secret.key), secret]] as const))
  const artistNames = new Map(shows.flatMap((show) => show.artists.flatMap((a) => (a.spotifyId ? [[a.spotifyId, a.name] as const] : []))))
  const rows = awards.map((q) => {
    const secret = secretByKey.get(q.key)
    // A history award is never announced, whoever asked for the evaluation; a live award keeps the caller's origin.
    const awardOrigin = historyOnly.has(editionId(q.key, q.scopeYear)) ? 'backfill' : origin
    return { badge_key: q.key, scope_year: q.scopeYear, metadata: metadataFor(q, awardOrigin, secret, secret ? artistNames.get(secret.spotify_id) ?? null : null) }
  })
  if (!await persist(userId, awardEpoch, rows)) return null
  return { granted: awards.map((q) => (q.scopeYear ? `${q.key}:${q.scopeYear}` : q.key)), inputs: { now, attendance, merch, secrets, held: rows.length === 0 && corrections.length === 0 && !awardsMoved && !options.archiveDoubleCounts ? held : null } }
}

/** What another reading of the dates does to one member's badges. Nothing is written. */
export interface BadgeEffect {
  /** The attended shows whose date is another one. */
  moved: string[]
  /** Badges that become possible only by it. */
  possible: Array<{ key: string; scopeYear: number | null; achievedOn: string | null }>
  /** Held badges whose records would give another date than the stored one, or none. The stored date stays (lib/achievements/corrections.ts). */
  dates: Array<{ key: string; scopeYear: number | null; from: string | null; to: string | null }>
}

/** The badge rules over the same records in two readings of them (lib/venue-dates/reading.ts). `until`: also read shows still ahead that a reading makes past. */
export async function badgeEffect(userId: string, now: Date, before: DateReading | undefined, after: DateReading | undefined, until = now): Promise<BadgeEffect> {
  const [records, held, secrets, merch] = await Promise.all([fetchAttendanceRecords(userId, until), fetchUnlockedBadges(userId), fetchSecretArtistBadges(), fetchMerch(userId)])
  const active = secrets.filter((secret) => !secret.archived_at)
  const under = (reading: DateReading | undefined) => {
    const attendance = attendanceOf(records, userId, now, reading)
    const input: RuleInput = { userId, shows: attendance.shows(attendance.selections), groups: attendance.groups, merch, secrets: ruleSecrets(active) }
    const all = qualifications(input)
    const context = { datedOnly: qualifications(datedRecordsOnly(input)), secrets: new Set(active.flatMap((secret) => [secret.key, secretTwinKey(secret.key)])) }
    return { days: new Map(input.shows.map((show) => [show.id, show.date])), awards: newAwards(all, held, undefined), dates: dateDifferences(all, held, context) }
  }
  const [old, next] = [under(before), under(after)]
  const known = new Set(old.awards.map((q) => editionOf(q.key, q.scopeYear)))
  const settled = new Set(old.dates.map((row) => JSON.stringify([row.badge_key, row.scope_year, row.achievedOn])))
  const stored = new Map(held.map((row) => [`${row.badge_key}|${row.scope_year ?? ''}`, typeof row.metadata?.achievedOn === 'string' ? row.metadata.achievedOn : null]))
  return {
    moved: [...next.days].filter(([id, day]) => old.days.get(id) !== day).map(([id]) => id),
    possible: next.awards.filter((q) => !known.has(editionOf(q.key, q.scopeYear))).map(({ key, scopeYear, achievedOn }) => ({ key, scopeYear, achievedOn })),
    dates: next.dates.filter((row) => !settled.has(JSON.stringify([row.badge_key, row.scope_year, row.achievedOn])))
      .map((row) => ({ key: row.badge_key, scopeYear: row.scope_year, from: stored.get(`${row.badge_key}|${row.scope_year ?? ''}`) ?? null, to: row.achievedOn })),
  }
}

/** When this instance last finished evaluating each member (lib/achievements/recent-evaluation.ts); read by the Recap request only. */
export const recentEvaluations = createRecentEvaluations()

/** Concurrent evaluations of one member on this server instance share one run when it covers what they ask for. */
const running = new Map<string, Array<{ years: number[] | undefined; origin: AwardOrigin; reconcile: boolean; promise: Promise<Evaluation> }>>()

const covers = (run: number[] | undefined, asked: number[] | undefined) =>
  run === undefined || (asked !== undefined && asked.every((year) => run.includes(year)))

/**
 * Evaluate and persist achievements for one member.
 * @param userId  the member's verified id
 * @param years   only evaluate yearly editions of these Eastern years; every lifetime achievement is evaluated anyway
 * @param now     the evaluation time; attendance counts only shows that started before it
 * @param origin  what started it (metadata; notifications ignore `backfill`)
 * Returns the newly recorded awards as `key` or `key:year`.
 *
 * Single-flight: a request joins a running evaluation of the same member only when that run covers every year it
 * asks for, so a narrower run never answers a broader request. Across instances the epoch protocol keeps results
 * correct; joining only avoids redundant work.
 */
export function evaluateAndUnlockBadges(
  userId: string, years?: number[], now: Date = new Date(), origin: AwardOrigin = 'badges', options: EvaluateOptions = {},
): Promise<string[]> {
  return evaluate(userId, years, now, origin, options).then((run) => run.granted)
}

/**
 * evaluateAndUnlockBadges for every year, also returning the records it read, so the Achievements page can describe progress
 * at the same moment without reading them a second time (getOwnAchievements `inputs`).
 */
export function evaluateAllForOwnAchievements(userId: string, now: Date, origin: AwardOrigin, after?: Promise<boolean>): Promise<Evaluation> {
  return evaluate(userId, undefined, now, origin, { after })
}

function evaluate(userId: string, years: number[] | undefined, now: Date, origin: AwardOrigin, options: EvaluateOptions): Promise<Evaluation> {
  const runs = running.get(userId) ?? []
  const reconcile = !!options.archiveDoubleCounts
  // A backfill never joins, and is never joined by, an evaluation whose awards may be celebrated. A reconciliation run
  // (it archives) is never joined and never joins: its result is specific to the identities it names.
  const joined = reconcile ? undefined
    : runs.find((run) => !run.reconcile && covers(run.years, years) && (run.origin === 'backfill') === (origin === 'backfill'))
  if (joined) return joined.promise
  const promise = (async () => {
    try {
      for (let attempt = 0; attempt < 3; attempt++) {
        const result = await evaluateOnce(userId, years, now, origin, options)
        if (result) return result
      }
      throw new Error('Badge eligibility kept changing during evaluation')
    } catch (err) {
      logStatisticsError('badge evaluation', err)
      throw new Error('Could not evaluate badges')
    }
  })()
  const entry = { years: years ? [...years] : undefined, origin, reconcile, promise }
  running.set(userId, [...runs, entry])
  const release = () => {
    const left = (running.get(userId) ?? []).filter((run) => run !== entry)
    if (left.length) running.set(userId, left)
    else running.delete(userId)
  }
  promise.then(() => recentEvaluations.record(userId, entry.years), () => undefined)
  promise.then(release, release)
  return promise
}

// ---------------------------------------------------------------------------
// What an artist selection would take away (MAINT-09, Group C; MAINT-12 §13.2)
// ---------------------------------------------------------------------------

const ARTIST_DEPENDENT = new Set(ARTIST_DEPENDENT_KEYS)

export interface BadgeRemoval {
  key: string
  scope_year: number | null
  name: string
  description: string
}

/**
 * The earned artist-dependent awards the member qualifies for with the stored selections but would not once `show` had
 * the selection `next` (null: back to the default). An award already unsupported before the change is never listed,
 * and only awards the member holds are named, so no hidden secret is revealed. Archived secret definitions are
 * included: archiving never bypasses an otherwise applicable correction (owner revision of R-10).
 */
export async function badgesRemovedBySelection(
  userId: string,
  showId: string,
  next: ReadonlySet<string> | null,
  now: Date = new Date(),
): Promise<{ badge: BadgeRemoval; award: UnlockedBadge }[]> {
  const [attendance, earned, secrets] = await Promise.all([
    fetchAttendance(userId, now),
    fetchUnlockedBadges(userId),
    fetchSecretArtistBadges(),
  ])
  const current = attendance.selections
  const proposed = new Map(current)
  if (next) proposed.set(showId, next)
  else proposed.delete(showId)

  const eligible = (selections: Selections) => new Set(qualifications({
    userId, shows: attendance.shows(selections), groups: attendance.groups, merch: [], secrets: ruleSecrets(secrets),
  }).map((q) => editionOf(q.key, q.scopeYear)))
  const before = eligible(current)
  const after = eligible(proposed)
  const definitions = new Map(secrets.map((secret) => [secret.key, secret]))

  return earned
    .filter((row) => ARTIST_DEPENDENT.has(row.badge_key) || definitions.has(row.badge_key))
    .filter((row) => {
      const edition = editionOf(row.badge_key, row.scope_year)
      return before.has(edition) && !after.has(edition)
    })
    .map((row) => {
      const definition = definitions.get(row.badge_key) ?? DEFINITIONS[row.badge_key]
      const badge: BadgeRemoval = {
        key: row.badge_key, scope_year: row.scope_year,
        name: definition?.name ?? 'Badge', description: definition?.description ?? '',
      }
      return { badge, award: row }
    })
    .sort((a, b) => a.badge.name.localeCompare(b.badge.name) || (a.badge.scope_year ?? 0) - (b.badge.scope_year ?? 0))
}

// ---------------------------------------------------------------------------
// The owner's collection
// ---------------------------------------------------------------------------

export interface OwnAchievements {
  awards: Award[]
  /** Active secret achievements (attendance definitions and their merchandise twins) the member has not discovered. */
  secretsHidden: number
  details: { figures: ProgressFigures; current: QualifyingRecords } | null
}

/**
 * The member's stored awards, earned secret display fields, and the anonymous count of undiscovered secrets.
 */
export async function getOwnAchievements(
  supabase: SupabaseClient, userId: string, detailTime?: Date, evaluated?: EvaluatedInputs,
): Promise<OwnAchievements> {
  // An evaluation that just read the member's records at this same moment answers for them (a joined run started at another
  // moment does not, and they are read again).
  const reuse = detailTime && evaluated && evaluated.now.getTime() === detailTime.getTime() ? evaluated : null
  const [held, secrets, inputs] = await Promise.all([
    evaluated?.held ?? fetchUnlockedBadges(userId),
    evaluated?.secrets ?? fetchSecretArtistBadges(),
    !detailTime ? null
      : reuse ? [reuse.attendance, reuse.merch] as const
        : Promise.all([fetchAttendance(userId, detailTime), fetchMerch(userId)]),
  ])
  const heldKeys = new Set(held.map((row) => row.badge_key))
  const earnedDefinitions = secrets.filter((definition) => heldKeys.has(definition.key) || heldKeys.has(secretTwinKey(definition.key)))
  const photos = await readSecretPhotos(supabase, earnedDefinitions)
  const infos = new Map<string, SecretInfo>()
  let hidden = 0
  for (const definition of secrets) {
    for (const kind of ['artist', 'merch'] as const) {
      const key = kind === 'artist' ? definition.key : secretTwinKey(definition.key)
      if (heldKeys.has(key)) {
        infos.set(key, {
          ...secretArtwork(kind, definition, photos), ...secretDisplay(kind, definition.name, definition.description),
          scope: kind === 'artist' && definition.scope === 'year' ? 'year' : 'lifetime',
        })
      } else if (!definition.archived_at) hidden++
    }
  }
  const awards = toAwards(held, infos)
  if (!inputs || !detailTime) return { awards, secretsHidden: hidden, details: null }
  const [attendance, merch] = inputs
  const input: RuleInput = { userId, shows: attendance.shows(attendance.selections), groups: attendance.groups, merch,
    secrets: ruleSecrets(earnedDefinitions) }
  const details = { figures: progressFigures(input, appYear(detailTime)), current: currentQualifyingRecords(input, awards) }
  return { awards, secretsHidden: hidden, details }
}

// ---------------------------------------------------------------------------
// Backfill
// ---------------------------------------------------------------------------

/**
 * Evaluate every member with a Going RSVP. Unclaimed legacy rows (no account) are skipped. Awards are recorded with
 * origin `backfill`, so they are never celebrated, and the run leaves one audit summary with counts only (§11.2).
 */
export async function backfillAllUsers(): Promise<{ processed: number; failed: number; totalNewBadges: number }> {
  const users = await readAll<{ id: string; user_id: string }>((from, to) => db()
    .from('rsvps').select('id, user_id', { count: 'exact' }).eq('status', 'going')
    .not('user_id', 'is', null).order('id').range(from, to), (row) => row.id)

  const uniqueUsers = [...new Set(users.map((u) => u.user_id))]
  let totalNew = 0
  let failed = 0
  for (const userId of uniqueUsers) {
    try {
      totalNew += (await evaluateAndUnlockBadges(userId, undefined, new Date(), 'backfill')).length
    } catch { failed++ }
  }
  const summary = { processed: uniqueUsers.length - failed, failed, totalNewBadges: totalNew }
  const { error } = await db().rpc('record_badge_backfill', {
    p_summary: { members: summary.processed, failures: summary.failed, awards: summary.totalNewBadges },
  })
  if (error) logStatisticsError('badge backfill audit', error)
  return summary
}
