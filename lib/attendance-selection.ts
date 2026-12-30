import 'server-only'
import { createHash } from 'node:crypto'
import type { SupabaseClient } from '@supabase/supabase-js'
import { z } from 'zod'
import { isAttended } from '@/lib/attendance'
import { artistKey, artistsAtShow, normalizedArtistName } from '@/lib/artist-attendance'
import { performancesOf } from '@/lib/performances'
import { badgesRemovedBySelection, evaluateAndUnlockBadges, readBadgeInputEpoch, type BadgeRemoval } from '@/lib/badges'
import { artistIdentityLabel, LINEUP_MAX } from '@/lib/entities'
import { badgesAreLookedFor, featureStateFor } from '@/lib/feature-access.server'
import { goesAhead } from '@/lib/show-lifecycle'
import { logStatisticsError, readAll } from '@/lib/statistics-read'
import { createSupabaseAdminClient } from '@/lib/supabase/admin'

// A member's own artist selection for one show (MAINT-09). Every read runs on the member's session, where row level
// security limits the selection tables to their own rows.
//
// Privilege (E3, DEC-137): the one write, public.save_attendance_selection, is executable only with the secret key, so
// that the badges a selection no longer supports are computed by this server and removed in the same transaction, and no
// member can call it with a list of their own. The member id passed to it is always the authenticated session's, handed
// down by the route; nothing in a request can name another member. The client is created per save.

export const selectionSchema = z.strictObject({
  /** false: back to the default (every artist, including ones added later). */
  custom: z.boolean(),
  entryIds: z.array(z.string().uuid()).max(LINEUP_MAX),
  /** The lineup and selection versions the member was looking at. */
  lineupRevision: z.number().int().min(0),
  stateVersion: z.number().int().min(0),
})
export const selectionSaveSchema = selectionSchema.extend({
  /** The badge removals the member was shown and accepted. */
  acknowledged: z.array(z.strictObject({ key: z.string().min(1).max(100), scope_year: z.number().int().nullable() })).max(500),
  confirmation: z.string().regex(/^[a-f0-9]{64}$/).optional(),
  /** Post-show review: also record that the member went through the show ("confirmed"). Never changes attendance itself. */
  review: z.literal('confirmed').optional(),
})
export type SelectionInput = z.infer<typeof selectionSchema>

export interface AttendanceArtist {
  /** Stable for one lineup revision; every billing of the artist toggles together. */
  key: string
  name: string
  /** Tells apart artists whose billed names read the same; null when the name is unambiguous. */
  note: string | null
  billing: string | null
  entryIds: string[]
  selected: boolean
  /** Added to the lineup after the member last saved or confirmed their selection. It counts already, unless they had left the artist out (MIG-140). */
  isNew: boolean
}

/**
 * One set on stage (V2.1 Task 6). A back-to-back set is one row; an artist's second set is its own row. The selection is
 * stored per lineup entry, so a row stands for the entries it contains.
 */
export interface AttendancePerformance {
  key: string
  entryIds: string[]
  /** Billed names in lineup order. */
  artists: string[]
  tag: string | null
  b2b: boolean
  billing: string | null
  /** Tells apart artists whose billed names read the same (as on the artist rows); null when unambiguous. */
  note: string | null
  selected: boolean
  isNew: boolean
  /** New and not selected, because the member had left this artist out: an earlier set of theirs, or before they were taken off the lineup. */
  leftOut?: boolean
  /** The member planned this set in the Event Companion. A plan only: never read as attendance. */
  planned: boolean
  startsAt: string | null
  /** The venue's time zone, for reading startsAt; absent when it has none (then Eastern). */
  zone?: string | null
  stage: string | null
}

export interface AttendanceSheet {
  /** A past show the member is Going to; only then can the selection change. */
  eligible: boolean
  /** False for a postponed or cancelled show: nobody went to it, whatever they answered (FT-0293). */
  goesAhead: boolean
  custom: boolean
  lineupRevision: number
  stateVersion: number
  artists: AttendanceArtist[]
  performances: AttendancePerformance[]
  /** The member's post-show review of this show, when they gave one. */
  review: 'confirmed' | 'dismissed' | null
}

interface LineupRow {
  id: string; slot: number; billed_name: string; billing: string | null; artist_id: string | null; added_revision: number
  set_tag: string | null; b2b_group: number | null
}
interface ScheduledSet { id: string; entry_id: string | null; stage: string | null; starts_at: string }

/**
 * What the Event Companion and the review record add to the sheet: the entries the member planned to see, when each set was
 * scheduled, and whether they already reviewed the show. All three are optional context. A failed read leaves the sheet
 * exactly as it was before this feature, and nothing here is ever counted as attendance.
 */
async function readCompanionContext(supabase: SupabaseClient, userId: string, showId: string) {
  const planned = new Set<string>()
  const times = new Map<string, ScheduledSet>()
  let review: 'confirmed' | 'dismissed' | null = null
  const [items, reviewed] = await Promise.all([
    supabase.from('show_schedule_items').select('id, entry_id, stage, starts_at').eq('show_id', showId).eq('kind', 'set').not('entry_id', 'is', null),
    supabase.from('attendance_reviews').select('status').eq('show_id', showId).eq('user_id', userId).maybeSingle(),
  ])
  if (!reviewed.error && (reviewed.data?.status === 'confirmed' || reviewed.data?.status === 'dismissed')) review = reviewed.data.status
  const scheduled = (items.error ? [] : items.data ?? []) as ScheduledSet[]
  if (scheduled.length) {
    for (const item of scheduled) if (item.entry_id) times.set(item.entry_id, item)
    // The sets somebody planned to see are Festival Mode's: no hint from them while it is off for the member.
    const festivalMode = await featureStateFor(supabase, 'festival_mode')
    if (festivalMode === null || festivalMode === 'off') return { planned, times, review }
    const picks = await supabase.from('companion_set_picks').select('item_id').eq('user_id', userId).in('item_id', scheduled.map((item) => item.id))
    const byItem = new Map(scheduled.map((item) => [item.id, item.entry_id]))
    for (const pick of picks.error ? [] : picks.data ?? []) {
      const entry = byItem.get(pick.item_id)
      if (entry) planned.add(entry)
    }
  }
  return { planned, times, review }
}

/** The sheet plus the stored entry ids, which decide whether a submitted selection changes anything. */
async function readState(supabase: SupabaseClient, userId: string, showId: string, now: Date) {
  const failed = (cause: unknown) => new Error('Could not load attendance', { cause })
  // The versions first: if anything changes while the rest is read, a later save is refused instead of overwriting it.
  const [show, state] = await Promise.all([
    supabase.from('shows').select('id, date_time, lifecycle_status, lineup_revision, place:venues(time_zone)').eq('id', showId).maybeSingle(),
    supabase.from('member_attendance_state').select('version').eq('user_id', userId).maybeSingle(),
  ])
  if (show.error || state.error) throw failed(show.error ?? state.error)
  if (!show.data) return null

  const [rsvp, selection, selected, lineup] = await Promise.all([
    supabase.from('rsvps').select('status').eq('show_id', showId).eq('user_id', userId).maybeSingle(),
    supabase.from('show_attendance_selections').select('reviewed_revision, left_out').eq('show_id', showId).eq('user_id', userId).maybeSingle(),
    readAll<{ entry_id: string }>((from, to) => supabase.from('show_attendance_entries')
      .select('entry_id', { count: 'exact' }).eq('show_id', showId).eq('user_id', userId).order('entry_id').range(from, to), (row) => row.entry_id),
    readAll<LineupRow>((from, to) => supabase.from('show_lineup')
      .select('id, slot, billed_name, billing, artist_id, added_revision, set_tag, b2b_group', { count: 'exact' }).eq('show_id', showId).order('slot').range(from, to), (row) => row.id),
  ])
  if (rsvp.error || selection.error) throw failed(rsvp.error ?? selection.error)
  const { planned, times, review } = await readCompanionContext(supabase, userId, showId)

  const custom = Boolean(selection.data)
  const stored = new Set(selected.map((row) => row.entry_id))
  const entries = new Map<string, LineupRow[]>()
  for (const row of lineup) {
    const key = artistKey(row)
    if (key) entries.set(key, [...(entries.get(key) ?? []), row])
  }
  const artists = artistsAtShow(lineup)
  const isAdded = (row: LineupRow) => custom && row.added_revision > selection.data!.reviewed_revision
  /** Nothing of this artist was billed when the member last looked. */
  const newArtist = (row: LineupRow) => (entries.get(artistKey(row) ?? '') ?? []).every(isAdded)
  /** What the database kept from the member's own choice when it did not select an added artist (private.carry_attendance_choices). */
  const remembered: readonly string[] = selection.data?.left_out ?? []
  const leftOut = (row: LineupRow) => {
    const own = (other: LineupRow) => artistKey(other) === artistKey(row) || (normalizedArtistName(other.billed_name) === normalizedArtistName(row.billed_name) && (!other.artist_id || !row.artist_id))
    const before = lineup.filter((other) => !isAdded(other) && own(other))
    if (before.length) return !before.some((other) => stored.has(other.id))
    return remembered.includes(artistKey(row) ?? '') || remembered.includes(`${row.artist_id ? 'name' : 'billed'}:${normalizedArtistName(row.billed_name)}`)
  }
  const names = new Map<string, number>()
  for (const artist of artists) names.set(normalizedArtistName(artist.name), (names.get(normalizedArtistName(artist.name)) ?? 0) + 1)
  const shared = artists.filter((artist) => names.get(normalizedArtistName(artist.name))! > 1)
  const identities = new Map<string, { id: string; disambiguation: string | null; spotify_id: string | null }>()
  const sharedIds = shared.flatMap((artist) => (artist.artistId ? [artist.artistId] : []))
  if (sharedIds.length) {
    const { data, error } = await supabase.from('artists').select('id, disambiguation, spotify_id').in('id', sharedIds)
    if (error) throw failed(error)
    for (const row of data ?? []) identities.set(row.id, row)
  }

  const noteOf = new Map<string, string | null>(artists.map((artist) => [
    artist.key,
    shared.includes(artist) ? (artist.artistId && identities.get(artist.artistId) ? artistIdentityLabel(identities.get(artist.artistId)!) : 'Not linked to an artist') : null,
  ]))

  const zone = (show.data.place as { time_zone?: string | null } | null)?.time_zone ?? null
  const sheet: AttendanceSheet = {
    eligible: isAttended(show.data, rsvp.data?.status ?? null, now),
    goesAhead: goesAhead(show.data),
    custom,
    lineupRevision: show.data.lineup_revision,
    stateVersion: Number(state.data?.version ?? 0),
    review,
    performances: performancesOf(lineup).map((performance) => {
      const rows = lineup.filter((row) => performance.entryIds.includes(row.id))
      const isSelected = !custom || rows.some((row) => stored.has(row.id))
      const isNew = rows.every(isAdded) || rows.some((row) => isAdded(row) && newArtist(row))
      const slot = rows.map((row) => times.get(row.id)).find(Boolean)
      return {
        key: performance.id,
        entryIds: performance.entryIds,
        artists: rows.map((row) => row.billed_name),
        tag: performance.tag,
        b2b: performance.b2b,
        billing: performance.billing,
        note: rows.map((row) => noteOf.get(artistKey(row) ?? ''))?.find(Boolean) ?? null,
        selected: isSelected,
        isNew,
        leftOut: isNew && !isSelected && rows.some((row) => isAdded(row) && leftOut(row)),
        planned: rows.some((row) => planned.has(row.id)),
        startsAt: slot?.starts_at ?? null,
        zone,
        stage: slot?.stage ?? null,
      }
    }),
    artists: artists.map((artist) => {
      const billed = entries.get(artist.key) ?? []
      const isSelected = !custom || billed.some((row) => stored.has(row.id))
      const identity = artist.artistId ? identities.get(artist.artistId) : undefined
      return {
        key: artist.key,
        name: artist.name,
        note: shared.includes(artist) ? (identity ? artistIdentityLabel(identity) : 'Not linked to an artist') : null,
        billing: artist.billing,
        entryIds: billed.map((row) => row.id),
        selected: isSelected,
        isNew: billed.every(isAdded),
      }
    }),
  }
  return { sheet, stored, lineupIds: new Set(lineup.map((row) => row.id)) }
}

export async function readAttendanceSheet(supabase: SupabaseClient, userId: string, showId: string, now: Date = new Date()) {
  return (await readState(supabase, userId, showId, now))?.sheet ?? null
}

export type SelectionFailure = {
  ok: false
  status: number
  error: string
  reason?: 'lineup' | 'attendance' | 'badges'
  badges?: BadgeRemoval[]
  confirmation?: string
}

const conflict = (reason: 'lineup' | 'attendance'): SelectionFailure => ({
  ok: false,
  status: 409,
  reason,
  error: reason === 'lineup'
    ? 'The lineup was edited while you were choosing, so nothing was saved.'
    : 'You saved a different selection for this show somewhere else.',
})
const NOT_ELIGIBLE: SelectionFailure = { ok: false, status: 403, error: 'Only a past show you marked Went can be customized.' }

/** Checks a submitted selection against what is stored now. `unchanged` saves are no-ops, however old the page is. */
async function check(supabase: SupabaseClient, userId: string, showId: string, input: SelectionInput) {
  const current = await readState(supabase, userId, showId, new Date())
  if (!current) return { ok: false, status: 404, error: 'Show not found' } satisfies SelectionFailure
  const wanted = new Set(input.custom ? input.entryIds : [])
  const unchanged = input.custom === current.sheet.custom && wanted.size === current.stored.size && [...wanted].every((id) => current.stored.has(id))
  if (!unchanged) {
    if (!current.sheet.eligible) return NOT_ELIGIBLE
    if (input.stateVersion !== current.sheet.stateVersion) return conflict('attendance')
    if (input.lineupRevision !== current.sheet.lineupRevision || [...wanted].some((id) => !current.lineupIds.has(id))) return conflict('lineup')
  }
  return { ok: true as const, unchanged, sheet: current.sheet, next: input.custom ? wanted : null }
}

const changedBadges: SelectionFailure = {
  ok: false, status: 409, reason: 'badges', error: 'Badge eligibility changed. Try saving again.',
}

async function selectionImpact(userId: string, showId: string, input: SelectionInput, next: ReadonlySet<string> | null, now: Date) {
  const removals = await badgesRemovedBySelection(userId, showId, next, now)
  const badges = removals.map(({ badge }) => badge)
  // Bind consent to this proposal and these earned rows without publishing award metadata or the global version.
  const confirmation = badges.length ? createHash('sha256').update(JSON.stringify([
    userId, showId, input.lineupRevision, input.stateVersion, next && [...next].sort(),
    removals.map(({ badge, award }) => [badge, award.unlocked_at, award.metadata]),
  ])).digest('hex') : undefined
  return { badges, confirmation }
}

/** The badges this selection would remove. Writes nothing. */
export async function previewSelection(supabase: SupabaseClient, userId: string, showId: string, input: SelectionInput) {
  for (let attempt = 0; attempt < 3; attempt++) {
    const epoch = await readBadgeInputEpoch()
    const checked = await check(supabase, userId, showId, input)
    if (!checked.ok) return checked
    if (checked.unchanged) return { ok: true as const, badges: [], confirmation: undefined }
    const impact = await selectionImpact(userId, showId, input, checked.next, new Date())
    if (epoch === await readBadgeInputEpoch()) return { ok: true as const, ...impact }
  }
  return changedBadges
}

const badgeList = (badges: ReadonlyArray<{ key: string; scope_year: number | null }>) =>
  badges.map((badge) => `${badge.key}|${badge.scope_year ?? ''}`).sort().join(',')

/**
 * Records the member's post-show review of one show ("confirmed" after going through the sets, "dismissed" for Not now). It
 * is its own record: it never changes attendance, the RSVP or the selection. The database allows it only for a started show
 * the member is Going to, and never downgrades a confirmed review to dismissed.
 */
export async function recordReview(supabase: SupabaseClient, showId: string, status: 'confirmed' | 'dismissed') {
  const { error } = await supabase.rpc('save_attendance_review', { p_show_id: showId, p_status: status })
  if (!error) return { ok: true as const }
  if (error.code === '42501') return { ok: false as const, status: 403, error: 'Only a past show you marked Went can be reviewed.' }
  if (error.code === 'P0002') return { ok: false as const, status: 404, error: 'Show not found' }
  logStatisticsError('attendance review', error)
  return { ok: false as const, status: 500, error: 'Could not save your review' }
}

/**
 * Saves the selection together with the badge removals the member accepted. When the removals differ from those, nothing
 * is saved and the current list comes back for another confirmation.
 */
export async function saveSelection(
  supabase: SupabaseClient, userId: string, showId: string,
  input: z.infer<typeof selectionSaveSchema>,
): Promise<{ ok: true; stateVersion: number; review: 'confirmed' | null } | SelectionFailure> {
  const saved = await saveSelectionOnly(supabase, userId, showId, input)
  if (saved.ok && !input.review) {
    // I-01: a member who has chosen their sets from the show page has answered the post-show question too. Without this the Home
    // card kept asking "Which sets did you see?" for a show they had just done. Best effort and silent: a show that is not yet
    // over or a failed record changes nothing, and the response stays exactly what a plain save always returned.
    await recordReview(supabase, showId, 'confirmed').catch(() => null)
    return { ...saved, review: null }
  }
  if (!saved.ok || !input.review) return saved.ok ? { ...saved, review: null } : saved
  // The selection is already saved. A review that cannot be recorded leaves the prompt for later, and the member's choices stand.
  const reviewed = await recordReview(supabase, showId, 'confirmed')
  return { ...saved, review: reviewed.ok ? 'confirmed' : null }
}

async function saveSelectionOnly(
  supabase: SupabaseClient, userId: string, showId: string,
  input: z.infer<typeof selectionSaveSchema>,
): Promise<{ ok: true; stateVersion: number } | SelectionFailure> {
  const admin = createSupabaseAdminClient()
  for (let attempt = 0; attempt < 3; attempt++) {
    const epoch = await readBadgeInputEpoch()
    const checked = await check(supabase, userId, showId, input)
    if (!checked.ok) return checked
    if (checked.unchanged) {
      // The choice stays as it is, and what was added since is no longer new. Only for the lineup the member had in front of them.
      if (checked.sheet.performances?.some((row) => row.isNew) && input.lineupRevision === checked.sheet.lineupRevision) {
        const { data, error } = await supabase.rpc('confirm_attendance_selection', { p_show_id: showId, p_lineup_revision: input.lineupRevision })
        if (!error && !data) return conflict('lineup')
        if (error) {
          logStatisticsError('attendance confirm', error)
          return { ok: false, status: 500, error: 'Could not save your selection' }
        }
      }
      return { ok: true, stateVersion: checked.sheet.stateVersion }
    }
    const now = new Date()
    const impact = await selectionImpact(userId, showId, input, checked.next, now)
    if (epoch !== await readBadgeInputEpoch()) continue
    const { badges, confirmation } = impact
    if (badgeList(badges) !== badgeList(input.acknowledged) || confirmation !== input.confirmation) {
      return { ...changedBadges, ...impact }
    }
    const { data, error } = await admin.rpc('save_attendance_selection', {
      p_user: userId,
      p_show_id: showId,
      p_custom: input.custom,
      p_entry_ids: input.custom ? input.entryIds : [],
      p_lineup_revision: input.lineupRevision,
      p_state_version: input.stateVersion,
      p_badge_epoch: epoch,
      p_evaluated_at: now.toISOString(),
      p_revoke: badges.map((badge) => ({ badge_key: badge.key, scope_year: badge.scope_year })),
    })
    if (!error) {
      // Anything newly earned is awarded as usual; while Badges are off it waits for the next look after they are back. What the member agreed to lose
      // above is taken away in both cases, or a badge would stand for a set they say they did not see. The selection is saved whether or not this succeeds.
      if (await badgesAreLookedFor(supabase)) await evaluateAndUnlockBadges(userId, undefined, new Date(), 'selection').catch(() => {})
      return { ok: true, stateVersion: Number(data) }
    }
    if ((error.code === 'PT409' && error.message === 'badges_changed') || error.code === '40001' || error.code === '40P01') continue
    if (error.code === 'PT409') return conflict(error.message === 'lineup_changed' ? 'lineup' : 'attendance')
    if (error.code === '23503') return conflict('lineup')
    if (error.code === '22023') return NOT_ELIGIBLE
    if (error.code === 'P0002') return { ok: false, status: 404, error: 'Show not found' }
    logStatisticsError('attendance save', error)
    return { ok: false, status: 500, error: 'Could not save your selection' }
  }
  return changedBadges
}
