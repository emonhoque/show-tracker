import 'server-only'
import type { SupabaseClient } from '@supabase/supabase-js'
import { DEFINITIONS } from '@/lib/achievements/catalogue'
import type { BadgeHold } from '@/lib/achievements/holds'
import { badgeEffect } from '@/lib/badges'
import { figureEffect } from '@/lib/goals.server'
import { readChunks, together } from '@/lib/statistics-read'
import type { DateReading } from '@/lib/venue-dates/reading'

/*
 * What another reading of the shows means for members (FT-0404): badges that become possible, badge dates that stay, shows by year and goals.
 * Used by the preview of one venue's correction, by the dry run of the venue-date rule, and by the preview of an import (V2.3.1). Nothing is written. The caller has checked that an
 * administrator or the operator asks.
 */

export interface MemberEffects {
  /** What has to wait for a decision, ready for private.badge_holds. */
  holds: Array<BadgeHold & { user_id: string }>
  /** Names of secret badges are not told. */
  badges: Array<{ member: string; badge: string; year: number | null }>
  /** Shows by year, for how many members the number changes. */
  years: Array<{ year: number; members: number }>
  /** Goals are private: only how many. */
  goals: { changed: number; reached: number; noLongerReached: number }
  /** For how many members the number of different artists, venues or cities changes. */
  figures: { artists: number; venues: number; cities: number }
}

export async function memberEffects(db: SupabaseClient, members: readonly string[], now: Date, before: DateReading | undefined, after: DateReading | undefined, options: {
  /** Shows that count as moved for every hold, besides those whose date differs. */
  changed?: readonly string[] | ((member: string) => readonly string[])
  /** Also read shows that start before this, for a reading in which a planned show becomes a past one. */
  until?: Date
  /** False: goals are not counted (a database without public.goal_terms_of). */
  goals?: boolean
} = {}): Promise<MemberEffects> {
  const { changed = [], until = now, goals: withGoals = true } = options
  const names = new Map((await readChunks(members, async (ids) => {
    const { data, error } = await db.from('profiles').select('id, display_name').in('id', ids).overrideTypes<Array<{ id: string; display_name: string | null }>, { merge: false }>()
    if (error || !data) throw new Error('Could not read the members', { cause: error })
    return data
  })).flat().map((row) => [row.id, row.display_name]))
  const holds: MemberEffects['holds'] = [], badges: MemberEffects['badges'] = []
  const years = new Map<number, number>(), goals = { changed: 0, reached: 0, noLongerReached: 0 }
  const figures = { artists: 0, venues: 0, cities: 0 }
  // A few members at once; the results are added up in the given order, so the same records always give the same answer.
  const effects = await together(members, async (userId) => ({ userId, effect: await badgeEffect(userId, now, before, after, until), own: await figureEffect(db, userId, now, before, after, withGoals) }))
  for (const { userId, effect, own } of effects) {
    const member = names.get(userId) || 'A member'
    const shows = [...new Set([...effect.moved, ...(typeof changed === 'function' ? changed(userId) : changed)])].sort()
    for (const { key, scopeYear } of effect.possible) {
      holds.push({ user_id: userId, badge_key: key, scope_year: scopeYear, kind: 'award', shows })
      badges.push({ member, badge: DEFINITIONS[key]?.name ?? 'A secret badge', year: scopeYear })
    }
    for (const { key, scopeYear } of effect.dates) holds.push({ user_id: userId, badge_key: key, scope_year: scopeYear, kind: 'date', shows })
    for (const { year } of own.years) years.set(year, (years.get(year) ?? 0) + 1)
    goals.changed += own.goals; goals.reached += own.reached; goals.noLongerReached += own.noLongerReached
    figures.artists += Number(own.artists); figures.venues += Number(own.venues); figures.cities += Number(own.cities)
  }
  return { holds, badges, years: [...years].sort(([a], [b]) => a - b).map(([year, count]) => ({ year, members: count })), goals, figures }
}
