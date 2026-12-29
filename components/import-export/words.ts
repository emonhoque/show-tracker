// How the review of a file writes dates, times and lineup steps: as everywhere in the app, not as the file stores them.
import { formatImportDate } from '@/components/show-import/words'
import { asText, type Value } from '@/lib/data-transfer/kinds'
import type { Change, LineupStep } from '@/lib/data-transfer/compare'
import { clockLabel } from '@/lib/show-start-times'

const DATE = String.raw`(\d{4}-\d{2}-\d{2})`, TIME = String.raw`((?:[01]\d|2[0-3]):[0-5]\d)`
const SPAN = new RegExp(`${DATE}[ T]${TIME}(?: to ${DATE}[ T]${TIME})?`, 'g')
const CLOCK = new RegExp(String.raw`(?<![\d:-])${TIME}(?![\d:])`, 'g')

/** "2027-06-12 21:30 to 2027-06-13 00:15" is "Sat, Jun 12, 2027, 9:30 PM to 12:15 AM (next day)". */
const spans = (text: string) => text.replace(SPAN, (_, day: string, from: string, until?: string, to?: string) => {
  const start = `${formatImportDate(day)}, ${clockLabel(from)}`
  if (!until || !to) return start
  const next = new Date(`${day}T12:00:00Z`)
  next.setUTCDate(next.getUTCDate() + 1)
  return `${start} to ${until === day ? clockLabel(to) : until === next.toISOString().slice(0, 10) ? `${clockLabel(to)} (next day)` : `${formatImportDate(until)}, ${clockLabel(to)}`}`
})

/** A sentence that names a time as it is stored ("The show page says 19:00 today"). */
export const readable = (text: string) => spans(text).replace(CLOCK, (time) => clockLabel(time))

const BILLING = { headliner: 'Headliner', support: 'Support', local: 'Local' } as const

/** Links without what every one of them starts with; an empty value says so. */
export function written(value: Value): string {
  const text = asText(value)
  if (/^\d{4}-\d{2}-\d{2}$/.test(text)) return formatImportDate(text)
  return text.replace(/^https:\/\/(www\.)?/, '') || 'empty'
}

/** "Add Kestrel (Support)", with its set after it when the file has one. */
export function addedArtist(step: Extract<LineupStep, { do: 'add' }>): string {
  const { artist, billing, set_label, set } = step
  const time = set && spans(set.ends ? `${set.starts} to ${set.ends}` : set.starts)
  return [`Add ${artist} (${[BILLING[billing], set_label].filter(Boolean).join(', ')})`, time, set?.stage].filter(Boolean).join(', ')
}

/** Both sides of a change in words. */
export function changeWords({ from, to, step, start }: Change): { from: string | null; to: string } {
  if (step?.do === 'add') return { from: null, to: addedArtist(step) }
  const side = (value: Value) => (step?.do === 'billing' ? BILLING[asText(value) as keyof typeof BILLING] ?? written(value) : step?.do === 'set' || start ? spans(asText(value)) : written(value))
  return { from: from === null ? null : side(from), to: side(to) }
}
