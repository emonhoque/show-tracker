import 'server-only'
import type { SupabaseClient } from '@supabase/supabase-js'
import { DEFINITIONS } from '@/lib/achievements/catalogue'
import type { BadgeHold } from '@/lib/achievements/holds'
import { badgeEffect } from '@/lib/badges'
import { figureEffect } from '@/lib/goals.server'
import { readChunks } from '@/lib/statistics-read'
import type { DateReading } from '@/lib/venue-dates/reading'

/*
 * What another reading of the dates means for members (FT-0404): badges that become possible, badge dates that stay, shows by year and goals.
 * Used by the preview of one venue's correction and by the dry run of the venue-date rule. Nothing is written. The caller has checked that an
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
}

export async function memberEffects(db: SupabaseClient, members: readonly string[], now: Date, before: DateReading | undefined, after: DateReading | undefined, options: {
  /** Shows that count as moved for every hold, besides those whose date differs. */
  changed?: readonly string[]
  /** False: goals are not counted (a database without public.goal_terms_of). */
  goals?: boolean
} = {}): Promise<MemberEffects> {
  const { changed = [], goals: withGoals = true } = options
  const names = new Map((await readChunks(members, async (ids) => {
    const { data, error } = await db.from('profiles').select('id, display_name').in('id', ids).overrideTypes<Array<{ id: string; display_name: string | null }>, { merge: false }>()
    if (error || !data) throw new Error('Could not read the members', { cause: error })
    return data
  })).flat().map((row) => [row.id, row.display_name]))
  const holds: MemberEffects['holds'] = [], badges: MemberEffects['badges'] = []
  const years = new Map<number, number>(), goals = { changed: 0, reached: 0, noLongerReached: 0 }
  for (const userId of members) {
    const member = names.get(userId) || 'A member'
    const [effect, figures] = await Promise.all([badgeEffect(userId, now, before, after), figureEffect(db, userId, now, before, after, withGoals)])
    const shows = [...new Set([...effect.moved, ...changed])].sort()
    for (const { key, scopeYear } of effect.possible) {
      holds.push({ user_id: userId, badge_key: key, scope_year: scopeYear, kind: 'award', shows })
      badges.push({ member, badge: DEFINITIONS[key]?.name ?? 'A secret badge', year: scopeYear })
    }
    for (const { key, scopeYear } of effect.dates) holds.push({ user_id: userId, badge_key: key, scope_year: scopeYear, kind: 'date', shows })
    for (const { year } of figures.years) years.set(year, (years.get(year) ?? 0) + 1)
    goals.changed += figures.goals; goals.reached += figures.reached; goals.noLongerReached += figures.noLongerReached
  }
  return { holds, badges, years: [...years].sort(([a], [b]) => a - b).map(([year, count]) => ({ year, members: count })), goals }
}
