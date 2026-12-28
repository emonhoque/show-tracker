import 'server-only'
import { createHash } from 'node:crypto'
import { readBadgeInputEpoch } from '@/lib/badges'
import type { SupabaseClient } from '@supabase/supabase-js'
import { readAll, readChunks } from '@/lib/statistics-read'
import { createSupabaseAdminClient } from '@/lib/supabase/admin'
import { memberEffects, type MemberEffects } from '@/lib/venue-dates/effects.server'
import { isAnswered, isChanged, outcomeOf, planCorrection, sameClock, type Answer, type ShowCorrection, type VenueShow } from '@/lib/venue-dates/plan'
import type { DateReading } from '@/lib/venue-dates/reading'

/*
 * The preview of a venue's correction and its saving (FT-0404, DEC-957). Both work everything out from the database with the application's own
 * rules; saving does it again and writes only when the result is what the administrator saw. For administrators: the route checks that first,
 * and public.correct_venue_dates checks the audited actor.
 */

export interface VenueDatesPreview {
  venue: { id: string; name: string; city: string; time_zone: string | null }
  time_zone: string | null
  shows: Array<ShowCorrection & { recycled: boolean; going: number }>
  /** Badges that only the new dates make possible: they are held until somebody decides (names of secret badges are not told). */
  badges: MemberEffects['badges']
  /** Stored badge dates that stay although the records would now say another one. */
  keptDates: number
  /** Shows by year, for how many members the number changes. */
  years: MemberEffects['years']
  /** Goals are private: only how many. */
  goals: MemberEffects['goals']
  /** Its shows are read on this clock already, whatever its name, and nothing at all would change: one confirmation is enough (DEC-969). */
  unchanged: boolean
  /** What was shown; saving needs the same. */
  print: string
}

type Correction = { preview: VenueDatesPreview; epoch: string; holds: MemberEffects['holds'] }

/** `session` is the administrator's own: the server key has no right to timetables, and only how many times each one holds is asked for. */
export async function workOutCorrection(session: SupabaseClient, venueId: string, timeZone: string | null, answers: Record<string, Answer>, now: Date): Promise<Correction | null> {
  const db = createSupabaseAdminClient()
  // First, so a change made while this reads is noticed when saving.
  const epoch = await readBadgeInputEpoch()
  type Row = Omit<VenueShow, 'sets'> & { recycled_at: string | null; going: Array<{ user_id: string | null }> }
  const [{ data: venue, error }, rows] = await Promise.all([
    db.from('venues').select('id, name, city, time_zone').eq('id', venueId).maybeSingle<VenueDatesPreview['venue']>(),
    readAll<Row>((from, to) => db.from('shows').select('id, title, date_time, time_local, recycled_at, going:rsvps(user_id)', { count: 'exact' })
      .eq('venue_id', venueId).eq('going.status', 'going').order('id').range(from, to).overrideTypes<Row[], { merge: false }>(), (row) => row.id),
  ])
  if (error) throw new Error('Could not read the venue', { cause: error })
  if (!venue) return null

  type Entry = { id: string; show_id: string }
  const entries = (await readChunks(rows.map((row) => row.id), (ids) => readAll<Entry>((from, to) => session.from('show_schedule_items').select('id, show_id', { count: 'exact' })
    .in('show_id', ids).order('id').range(from, to).overrideTypes<Entry[], { merge: false }>(), (row) => row.id))).flat()
  const sets = (row: Row) => (row.recycled_at ? null : entries.filter((entry) => entry.show_id === row.id).length)
  const plan = planCorrection(rows.map((row) => ({ ...row, sets: sets(row) })), venue.time_zone, timeZone, answers)
  const stored = new Map(rows.map((row) => [row.id, row]))
  const after: DateReading = {
    zones: new Map([[venueId, timeZone]]),
    starts: new Map(plan.filter(isChanged).map((show) => { const { start, time } = outcomeOf(show); return [show.id, { start, time }] })),
  }
  // Also when the clock stays the same: that nothing changes is worked out, not assumed.
  const members = [...new Set(plan.filter((show) => !stored.get(show.id)!.recycled_at)
    .flatMap((show) => stored.get(show.id)!.going.flatMap(({ user_id }) => user_id ?? [])))].sort()
  const { holds, badges, years, goals } = await memberEffects(db, members, now, undefined, after, { changed: plan.filter(isChanged).map((show) => show.id) })
  const shown = {
    venue, time_zone: timeZone,
    shows: plan.map((show) => ({ ...show, recycled: stored.get(show.id)!.recycled_at !== null, going: stored.get(show.id)!.going.length })),
    badges, keptDates: holds.filter((hold) => hold.kind === 'date').length,
    years, goals,
    unchanged: plan.every(sameClock) && !plan.some(isChanged) && holds.length === 0 && years.length === 0 && goals.changed === 0,
  }
  return { preview: { ...shown, print: createHash('sha256').update(JSON.stringify([shown, holds])).digest('hex') }, epoch, holds }
}

/** Saves what the administrator saw, or nothing. */
export async function saveCorrection(actorId: string, { preview, epoch, holds }: Correction): Promise<{ status: 'saved'; shows: number } | { status: 'changed' | 'not_found' | 'unanswered' }> {
  // Where nothing changes, a show whose two times disagree already stays as it is, unanswered.
  if (!preview.unchanged && !isAnswered(preview.shows)) return { status: 'unanswered' }
  const { data, error } = await createSupabaseAdminClient({ auditActorId: actorId }).rpc('correct_venue_dates', {
    p_venue_id: preview.venue.id, p_from_zone: preview.venue.time_zone, p_to_zone: preview.time_zone, p_badge_epoch: epoch, p_holds: holds,
    p_shows: preview.shows.map((show) => {
      const next = outcomeOf(show)
      return { id: show.id, from_start: show.stored.date_time, from_time: show.stored.time_local, ...(isChanged(show) ? { start: next.start, time: next.time } : { start: show.stored.date_time, time: show.stored.time_local }), sets: show.answer === 'written' }
    }),
  })
  if (error) throw new Error('Could not save the dates', { cause: error })
  return data as { status: 'saved'; shows: number }
}
