import 'server-only'
import { createHash } from 'node:crypto'
import { DEFINITIONS } from '@/lib/achievements/catalogue'
import type { BadgeHold } from '@/lib/achievements/holds'
import { badgeEffect, readBadgeInputEpoch } from '@/lib/badges'
import { figureEffect } from '@/lib/goals.server'
import { zoneOfShow } from '@/lib/show-calendar'
import { readAll, readChunks } from '@/lib/statistics-read'
import { createSupabaseAdminClient } from '@/lib/supabase/admin'
import { isAnswered, isChanged, outcomeOf, planCorrection, type Answer, type ShowCorrection, type VenueShow } from '@/lib/venue-dates/plan'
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
  badges: Array<{ member: string; badge: string; year: number | null }>
  /** Stored badge dates that stay although the records would now say another one. */
  keptDates: number
  /** Shows by year, for how many members the number changes. */
  years: Array<{ year: number; members: number }>
  /** Goals are private: only how many. */
  goals: { changed: number; reached: number; noLongerReached: number }
  /** What was shown; saving needs the same. */
  print: string
}

type Correction = { preview: VenueDatesPreview; epoch: string; holds: Array<BadgeHold & { user_id: string }> }

export async function workOutCorrection(venueId: string, timeZone: string | null, answers: Record<string, Answer>, now: Date): Promise<Correction | null> {
  const db = createSupabaseAdminClient()
  // First, so a change made while this reads is noticed when saving.
  const epoch = await readBadgeInputEpoch()
  type Row = VenueShow & { recycled_at: string | null; going: Array<{ user_id: string | null }> }
  const [{ data: venue, error }, rows] = await Promise.all([
    db.from('venues').select('id, name, city, time_zone').eq('id', venueId).maybeSingle<VenueDatesPreview['venue']>(),
    readAll<Row>((from, to) => db.from('shows').select('id, title, date_time, time_local, recycled_at, going:rsvps(user_id)', { count: 'exact' })
      .eq('venue_id', venueId).eq('going.status', 'going').order('id').range(from, to).overrideTypes<Row[], { merge: false }>(), (row) => row.id),
  ])
  if (error) throw new Error('Could not read the venue', { cause: error })
  if (!venue) return null

  const plan = planCorrection(rows, venue.time_zone, timeZone, answers)
  const stored = new Map(rows.map((row) => [row.id, row]))
  const after: DateReading = {
    zones: new Map([[venueId, timeZone]]),
    starts: new Map(plan.filter(isChanged).map((show) => { const { start, time } = outcomeOf(show); return [show.id, { start, time }] })),
  }
  // A zone on the same clock changes no date by itself, so only the shows that are changed matter.
  const sameClock = zoneOfShow(venue.time_zone) === zoneOfShow(timeZone)
  const members = [...new Set(plan.filter((show) => (!sameClock || isChanged(show)) && !stored.get(show.id)!.recycled_at)
    .flatMap((show) => stored.get(show.id)!.going.flatMap(({ user_id }) => user_id ?? [])))].sort()
  const names = new Map((await readChunks(members, async (ids) => {
    const { data, error } = await db.from('profiles').select('id, display_name').in('id', ids).overrideTypes<Array<{ id: string; display_name: string | null }>, { merge: false }>()
    if (error || !data) throw new Error('Could not read the members', { cause: error })
    return data
  })).flat().map((row) => [row.id, row.display_name]))
  const holds: Correction['holds'] = []
  const badges: VenueDatesPreview['badges'] = [], years = new Map<number, number>(), goals = { changed: 0, reached: 0, noLongerReached: 0 }
  const changed = plan.filter(isChanged).map((show) => show.id)
  for (const userId of members) {
    const member = names.get(userId) || 'A member'
    const [effect, figures] = await Promise.all([badgeEffect(userId, now, undefined, after), figureEffect(db, userId, now, undefined, after)])
    const shows = [...new Set([...effect.moved, ...changed])].sort()
    for (const { key, scopeYear } of effect.possible) {
      holds.push({ user_id: userId, badge_key: key, scope_year: scopeYear, kind: 'award', shows })
      badges.push({ member, badge: DEFINITIONS[key]?.name ?? 'A secret badge', year: scopeYear })
    }
    for (const { key, scopeYear } of effect.dates) holds.push({ user_id: userId, badge_key: key, scope_year: scopeYear, kind: 'date', shows })
    for (const { year } of figures.years) years.set(year, (years.get(year) ?? 0) + 1)
    goals.changed += figures.goals; goals.reached += figures.reached; goals.noLongerReached += figures.noLongerReached
  }
  const shown = {
    venue, time_zone: timeZone,
    shows: plan.map((show) => ({ ...show, recycled: stored.get(show.id)!.recycled_at !== null, going: stored.get(show.id)!.going.length })),
    badges, keptDates: holds.filter((hold) => hold.kind === 'date').length,
    years: [...years].sort(([a], [b]) => a - b).map(([year, count]) => ({ year, members: count })), goals,
  }
  return { preview: { ...shown, print: createHash('sha256').update(JSON.stringify([shown, holds])).digest('hex') }, epoch, holds }
}

/** Saves what the administrator saw, or nothing. */
export async function saveCorrection(actorId: string, { preview, epoch, holds }: Correction): Promise<{ status: 'saved'; shows: number } | { status: 'changed' | 'not_found' | 'unanswered' }> {
  if (!isAnswered(preview.shows)) return { status: 'unanswered' }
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
