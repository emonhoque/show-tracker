import { clockLabel } from '@/lib/show-start-times'

/** "Fri, Jun 12, 2027" for a calendar date of the package; it is the venue's date already. */
export function formatImportDate(date: string): string {
  const parsed = new Date(`${date}T12:00:00Z`)
  if (Number.isNaN(parsed.getTime())) return date || 'No date'
  return parsed.toLocaleDateString('en-US', { timeZone: 'UTC', weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' })
}
export const writtenTime = (time: string) => (/^\d{2}:\d{2}$/.test(time) ? clockLabel(time) : time || 'no time')
export const plural = (count: number, one: string, many = `${one}s`) => `${count} ${count === 1 ? one : many}`
