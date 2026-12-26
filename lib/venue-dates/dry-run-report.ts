// The dry run of the venue-date rule in words (FT-0404): numbers for the screen, the list for the owner, and the statement that stores the
// approved holds. Pure.
import type { DryRun } from '@/lib/venue-dates/dry-run.server'

const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`
const total = <T>(rows: readonly T[], of: (row: T) => number) => rows.reduce((sum, row) => sum + of(row), 0)

export function dryRunReport({ shows, moved, unequal, withoutZone, members, effects, goalsCounted }: DryRun): { summary: string; details: string } {
  const past = moved.filter((show) => show.past).length
  const years = moved.filter((show) => show.from.slice(0, 4) !== show.to.slice(0, 4)).length, months = moved.filter((show) => show.from.slice(0, 7) !== show.to.slice(0, 7)).length
  const summary = [
    `Shows read: ${shows}`,
    `Shows with another date: ${moved.length} (${past} past, ${moved.length - past} ahead); into another month: ${months}; into another year: ${years}`,
    `Members Going to one of them: ${members}`,
    `Badges that would become possible (to hold): ${effects.badges.length}`,
    `Stored badge dates that would differ (they stay): ${effects.holds.filter((hold) => hold.kind === 'date').length}`,
    `Yearly numbers of shows that change: ${total(effects.years, (year) => year.members)}`,
    goalsCounted ? `Goals that count differently: ${effects.goals.changed} (newly reached ${effects.goals.reached}, no longer reached ${effects.goals.noLongerReached})`
      : 'Goals: not counted, this database has no MIG-127 yet',
    `Shows whose written time is not their stored start: ${unequal.length} (${unequal.filter((show) => !show.past).length} ahead)`,
    `Shows at venues without a time zone, read as Eastern: ${total(withoutZone, (row) => row.shows)}`,
  ].join('\n')
  const part = (title: string, lines: string[]) => [title, ...(lines.length ? lines.map((line) => `  ${line}`) : ['  none'])].join('\n')
  return {
    summary,
    details: [
      part('SHOWS WITH ANOTHER DATE', moved.map((show) => `${show.from} -> ${show.to}  ${show.title}, ${show.venue} (${show.zone})${show.past ? '' : ', ahead'}; Going: ${show.going}  [${show.id}]`)),
      part('BADGES THAT WOULD BECOME POSSIBLE: held until you say yes or no', effects.badges.map((row) => `${row.member}: ${row.badge}${row.year ? ` ${row.year}` : ''}`)),
      part('YEARS WHOSE NUMBER OF SHOWS CHANGES', effects.years.map((row) => `${row.year}: ${count(row.members, 'member')}`)),
      part('WRITTEN TIME AND STORED START DISAGREE', unequal.map((show) => `${show.date}  ${show.title}, ${show.venue}: written ${show.written}, stored start ${show.stored} (${show.zone ?? 'no time zone, read as Eastern'})${show.past ? '' : ', AHEAD'}  [${show.id}]`)),
      part('SHOWS AT VENUES WITHOUT A TIME ZONE', withoutZone.map((row) => `${row.place}: ${row.shows}`)),
    ].join('\n\n'),
  }
}

export function holdsSql({ effects: { holds, badges } }: DryRun): string {
  if (holds.length === 0) return '-- Nothing to hold.\n'
  const json = JSON.stringify(holds, null, 1).replaceAll("'", "''")
  return [
    `-- The hold list of the venue-date rule (FT-0404, DEC-957 step 3): ${count(badges.length, 'badge')} not awarded until an administrator says yes, and`,
    `-- ${count(holds.length - badges.length, 'stored badge date')} that stay as they are. Needs MIG-127. Run it before the application with the new rule goes live.`,
    `select public.record_badge_holds('${json}'::jsonb, 'The venue-date rule of 2.2.6');`, '',
  ].join('\n')
}
