// What the Highlights say and which shows each one points to, for a year and for All time. Pure: every figure is the
// Recap's own (lib/recap-stats.ts). Two rules: a tie names everyone in it, and a highlight describes something that
// happened, so nobody leads when everyone was seen once and there is no entry for "none".
import { showDay, showMonth, showWeekday, showYear } from '@/lib/show-calendar'
import { isLifetime, WEEKDAY_NAMES, type AnyRecap, type MonthRef, type ShowRef } from '@/lib/recap-stats'
import { calendarDay, datedDay, monthName, plural, showDate } from './RecapParts'

export type FactKey = 'night' | 'streak' | 'backToBack' | 'break' | 'solo'

export interface Fact {
  key: FactKey
  label: string
  value: string
  note: string
  /** The attended shows it is about. */
  shows: ReadonlySet<string>
}

const joined = (...parts: Array<string | false>) => parts.filter(Boolean).join(' · ')
const monthNumber = ({ year, monthIndex }: MonthRef) => year * 12 + monthIndex

/** The smaller facts of a period, in reading order. */
export function recapFacts(recap: AnyRecap): Fact[] {
  const lifetime = isLifetime(recap)
  const me = recap.personal
  const date = (show: ShowRef) => showDate(show, lifetime)
  const about = (test: (show: (typeof me.shows)[number]) => boolean) => new Set(me.shows.filter(test).map((show) => show.id))
  const facts: Fact[] = []

  // A night with one show leads nothing: every other night with one show is its equal.
  const night = me.mostCommonDay
  if (night && night.count > 1) {
    facts.push({
      key: 'night', label: 'Favorite night', value: night.day,
      note: joined(plural(night.count, 'show'), night.tiedWith > 0 && `Tied with ${plural(night.tiedWith, 'other night')}`),
      shows: about((show) => WEEKDAY_NAMES[showWeekday(show.dateTime, show.zone)] === night.day),
    })
  }
  const streak = lifetime ? recap.personal.streak : null
  if (streak && streak.months > 1) {
    const [from, to] = [monthNumber(streak.from), monthNumber(streak.to)]
    facts.push({
      key: 'streak', label: 'Longest monthly streak', value: plural(streak.months, 'month'),
      note: joined(`${monthName(streak.from, true)} to ${monthName(streak.to, true)}`, streak.tiedWith > 0 && `Tied with ${plural(streak.tiedWith, 'other run')}`),
      shows: about((show) => { const month = showYear(show.dateTime, show.zone) * 12 + showMonth(show.dateTime, show.zone); return month >= from && month <= to }),
    })
  }
  const { count, runs } = me.backToBack
  if (count > 0) {
    const calendar = lifetime ? datedDay : calendarDay
    const say = (run: readonly string[]) => (run.length > 2 ? `${calendar(run[0])} to ${calendar(run.at(-1)!)}` : run.map(calendar).join(' and '))
    const nights = new Set(runs.flat())
    facts.push({
      key: 'backToBack', label: 'Back-to-back nights', value: String(count),
      note: runs.length > 2 || (lifetime && runs.length > 1) ? `Latest ${say(runs.at(-1)!)}` : runs.map(say).join(' · '),
      shows: about((show) => nights.has(showDay(show.dateTime, show.zone))),
    })
  }
  if (me.longestGap) {
    const { days, from, to } = me.longestGap
    facts.push({
      key: 'break', label: 'Longest break', value: plural(days, 'day'), note: `${date(from)} to ${date(to)}`,
      shows: about((show) => show.id === from.id || show.id === to.id),
    })
  }
  if (me.solos > 0) {
    facts.push({ key: 'solo', label: 'Solo shows', value: String(me.solos), note: 'You were the only member going', shows: about((show) => show.solo) })
  }
  return facts
}

/** What did not happen, in one line instead of a highlight each; null when there is nothing to say. */
export function recapAbsences(recap: AnyRecap): string | null {
  const me = recap.personal
  if (me.totalShows < 2) return null
  const none = [me.solos === 0 && 'solo shows', me.backToBack.count === 0 && 'back-to-back nights'].filter(Boolean)
  return none.length ? `No ${none.join(' or ')} ${isLifetime(recap) ? 'yet' : `in ${recap.year}${recap.complete ? '' : ' so far'}`}.` : null
}

/** Who leads a ranking: everyone on the highest count, or nobody when each was seen once. */
export function leaders<T extends { count: number }>(ranking: readonly T[]): { top: T[]; count: number; once: boolean } | null {
  if (!ranking.length) return null
  const count = ranking[0].count
  return { top: ranking.filter((entry) => entry.count === count), count, once: count === 1 }
}

const WORDS = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine']
export const numberWord = (n: number) => WORDS[n] ?? String(n)
