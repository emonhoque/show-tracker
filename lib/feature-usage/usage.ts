// Feature Usage (FT-0412): the answer of public.admin_feature_usage() checked, and what the page says about it. Pure and client-safe.
//
// Zero and "not available" are two things here and never meet. A zero is a number the database counted. Everything else (no record exists, the answer could not be read,
// nobody has the feature, a period was asked of a record without a date) is `unavailable` with its reason, and has no number at all.
import { AUDIENCES, AVAILABLE_FEATURES, type Audience, type AvailableFeature } from '@/lib/feature-access'
import { RECORDED, UNRECORDED, type FigureId, type Recorded, type UsageCategory } from './figures'

export const PERIODS = ['all', '365', '90', '30'] as const
export type Period = (typeof PERIODS)[number]
export const PERIOD_LABELS: Record<Period, string> = { all: 'All time', 365: 'Year', 90: '90 days', 30: '30 days' }
const PERIOD_WORDS: Record<Period, string> = { all: '', 365: ' in the last 365 days', 90: ' in the last 90 days', 30: ' in the last 30 days' }

/** Members with a record, records, and how many of those members have the feature now. */
export type Counted = readonly [members: number, records: number, having: number]
export interface FigureAnswer { periods: Partial<Record<Period, Counted>>; /** 'YYYY-MM' and its records. Only where a date says when a record was made. */ months: Record<string, number> | null; /** Records that carry a name of the first version. */ old: number }
export interface FeatureUsage {
  counted_at: string
  /** Active members. */
  members: number
  /** null: this feature could not be read. */
  features: Record<AvailableFeature, { audience: Audience; have: number } | null>
  /** How many members hide a feature, by its name in lib/features.ts. */
  hidden: Record<string, number>
  /** null: this figure could not be read. */
  figures: Record<FigureId, FigureAnswer | null>
}

const whole = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
const record = (value: unknown): Record<string, unknown> | null => (value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null)
const counted = (value: unknown): Counted | null => (Array.isArray(value) && value.length === 3 && value.every(whole) && value[2] <= value[0] && value[0] <= value[1] ? value as unknown as Counted : null)
const numbers = (value: unknown, name: RegExp): Record<string, number> | null => {
  const entries = Object.entries(record(value) ?? { '': null })
  return entries.every(([key, n]) => name.test(key) && whole(n)) ? Object.fromEntries(entries) as Record<string, number> : null
}

function figureOf(value: unknown, dated: string): FigureAnswer | null {
  const answer = record(value)
  if (!answer || answer.dated !== dated || !whole(answer.old)) return null
  const wanted = PERIODS.filter((period) => period === 'all' || dated !== 'none')
  const periods = Object.fromEntries(wanted.map((period) => [period, counted(answer[period])]))
  const months = dated === 'created' ? numbers(answer.months, /^\d{4}-\d{2}$/) : null
  // One wrong part makes the figure unreadable: a page about numbers shows no half of one.
  return Object.values(periods).includes(null) || (dated === 'created' && !months) ? null : { periods: periods as FigureAnswer['periods'], months, old: answer.old }
}

/** The answer of the database, with what this version knows and nothing else; null when it is none. A figure that is missing or odd is null, never zero. */
export function featureUsageOf(value: unknown): FeatureUsage | null {
  const answer = record(value), figures = record(answer?.figures), features = record(answer?.features)
  if (!answer || !figures || !features || typeof answer.counted_at !== 'string' || !whole(answer.members)) return null
  return {
    counted_at: answer.counted_at, members: answer.members, hidden: numbers(answer.hidden, /^[a-z_]+$/) ?? {},
    features: Object.fromEntries(AVAILABLE_FEATURES.map((id) => {
      const row = record(features[id])
      return [id, row && AUDIENCES.includes(row.audience as Audience) && whole(row.have) ? { audience: row.audience, have: row.have } : null]
    })) as FeatureUsage['features'],
    figures: Object.fromEntries(RECORDED.map(({ id, dated }) => [id, figureOf(figures[id], dated)])) as FeatureUsage['figures'],
  }
}

export type Unavailable = 'no_record' | 'unreadable' | 'off' | 'nobody_has' | 'no_dates'
export type Reading =
  | { state: 'counted'; members: number; records: number; /** Members who may use it. */ have: number; /** Of them, how many do: 0 to 1. null where having it is no use. */ share: number | null; /** Members with records who do not have the feature any more. */ former: number }
  | { state: 'unavailable'; why: Unavailable; /** Records from before, of a feature that nobody has now. */ kept: number }

const unavailable = (why: Unavailable, kept = 0): Reading => ({ state: 'unavailable', why, kept })

/** What is known about one figure in one period. */
export function readingOf(usage: FeatureUsage, figure: Recorded, period: Period): Reading {
  const answer = usage.figures[figure.id as FigureId], access = figure.feature ? usage.features[figure.feature] : { audience: 'everyone' as const, have: usage.members }
  if (!answer?.periods.all || !access) return unavailable('unreadable')
  if (access.audience === 'nobody') return unavailable('off', answer.periods.all[1])
  if (access.have === 0) return unavailable('nobody_has', answer.periods.all[1])
  const numbers = answer.periods[period]
  if (!numbers) return unavailable('no_dates')
  const [members, records, having] = numbers
  return { state: 'counted', members, records, have: access.have, share: figure.follows ? null : having / access.have, former: members - having }
}

export const UNAVAILABLE_WORDS: Record<Unavailable, string> = {
  no_record: 'Never recorded', unreadable: 'Could not be read', off: 'Turned off in Access Management', nobody_has: 'No active member has it', no_dates: 'No dates are kept, so only all time can be shown',
}

const number = (n: number) => n.toLocaleString('en-US')
const several = (n: number, [one, many]: readonly [string, string]) => `${number(n)} ${n === 1 ? one : many}`
const MEMBER = ['member', 'members'] as const
/** Whole percent; one of many members is never shown as 0 %, and all but one never as 100 %. */
export const percent = (share: number): string => (share > 0 && share < 0.01 ? 'under 1%' : share < 1 && share > 0.99 ? 'over 99%' : `${Math.round(share * 100)}%`)

/** The one line of a figure: "5 of 10 members (50%) · 20 cards". A zero says 0; what is not available says so and why. */
export function readingWords(reading: Reading, figure: Recorded, period: Period): string {
  if (reading.state === 'unavailable') return `Not available. ${UNAVAILABLE_WORDS[reading.why]}${reading.kept ? ` · ${several(reading.kept, figure.counts)} from before ${reading.kept === 1 ? 'is' : 'are'} kept` : ''}`
  const { members, records, have, share, former } = reading
  const who = share === null ? several(members, MEMBER) : `${number(members - former)} of ${several(have, MEMBER)} (${percent(share)})`
  return `${who} · ${several(records, figure.counts)}${PERIOD_WORDS[period]}`
}

export interface UsageRow { figure: Recorded; reading: Reading }
export const SORTS = ['most', 'share', 'least'] as const
export type UsageSort = (typeof SORTS)[number]
export const SORT_LABELS: Record<UsageSort, string> = { most: 'Most members', share: 'Highest share', least: 'Fewest members' }

/** What can be counted, in the order asked for, and apart from it what cannot. */
export function usageRows(usage: FeatureUsage, { period, category, sort }: { period: Period; category: UsageCategory | 'all'; sort: UsageSort }): { counted: UsageRow[]; missing: { id: string; label: string; words: string }[] } {
  const wanted = <T extends { category: UsageCategory }>(list: readonly T[]) => list.filter((entry) => category === 'all' || entry.category === category)
  const rows = wanted<Recorded>(RECORDED).map((figure) => ({ figure, reading: readingOf(usage, figure, period) }))
  const rank = ({ reading }: UsageRow): readonly number[] => (reading.state === 'counted' ? sort === 'share' ? [reading.share ?? -1, reading.members, reading.records] : [reading.members, reading.records] : [])
  const order = (a: UsageRow, b: UsageRow) => {
    const [left, right] = [rank(a), rank(b)], at = left.findIndex((value, index) => value !== right[index])
    return at < 0 ? 0 : (right[at] - left[at]) * (sort === 'least' ? -1 : 1)
  }
  return {
    counted: rows.filter(({ reading }) => reading.state === 'counted').sort(order),
    missing: [
      ...rows.flatMap(({ figure, reading }) => (reading.state === 'unavailable' ? [{ id: figure.id, label: figure.label, words: readingWords(reading, figure, period) }] : [])),
      ...wanted(UNRECORDED).map(({ id, label, why }) => ({ id, label, words: `Not available. ${UNAVAILABLE_WORDS.no_record}. ${why}` })),
    ],
  }
}

/**
 * The course of a figure: the last twelve months up to the count, or fewer when its first record is younger, the newest first. A month without a record in between is a
 * counted zero; before the first record nothing is said. null where no date tells when a record was made.
 */
export function courseOf(usage: FeatureUsage, id: FigureId): { months: { month: string; records: number }[]; earlier: number } | null {
  const months = usage.figures[id]?.months
  if (!months) return null
  const known = Object.keys(months).sort(), last = new Date(usage.counted_at)
  const window = Array.from({ length: 12 }, (_, back) => new Date(Date.UTC(last.getUTCFullYear(), last.getUTCMonth() - back, 1)).toISOString().slice(0, 7)).filter((month) => known.length > 0 && month >= known[0])
  return { months: window.map((month) => ({ month, records: months[month] ?? 0 })), earlier: known.filter((month) => month < (window.at(-1) ?? '')).reduce((sum, month) => sum + months[month], 0) }
}
const monthName = new Intl.DateTimeFormat('en-US', { month: 'short', year: 'numeric', timeZone: 'UTC' })
export const monthWords = (month: string): string => monthName.format(new Date(`${month}-01T00:00:00Z`))
