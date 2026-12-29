import { clockLabel } from '@/lib/show-start-times'
import type { ZoneQuestion } from '@/lib/show-import/review'
import { zoneName } from '@/lib/time'

/** "Fri, Jun 12, 2027" for a calendar date of the package; it is the venue's date already. */
export function formatImportDate(date: string): string {
  const parsed = new Date(`${date}T12:00:00Z`)
  if (Number.isNaN(parsed.getTime())) return date || 'No date'
  return parsed.toLocaleDateString('en-US', { timeZone: 'UTC', weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' })
}
export const writtenTime = (time: string) => (/^\d{2}:\d{2}$/.test(time) ? clockLabel(time) : time || 'no time')
export const plural = (count: number, one: string, many = `${one}s`) => `${count} ${count === 1 ? one : many}`

/** A question about a venue's clock in words, and what its button for leaving things as they are says. */
export function zoneWords({ why, zone, others, existing }: ZoneQuestion, city: string): { text: string; keep: string } {
  const name = (one: string) => zoneName(new Date(), one)
  const read = name(zone)
  const text = why === 'package' ? `The package says ${name(others[0])}, but this venue is on ${read}. Its times are read as ${read}.`
    : why === 'place' ? existing
      ? `This venue has no time zone in Show Tracker, so its times are read as ${read}. ${city} is on ${others.map(name).join(' or ')}: set it on the venue first, then open the package again.`
      : `The times are read as ${read}, but ${city} is on ${others.map(name).join(' or ')}.`
    : existing ? `This venue has no time zone in Show Tracker, so its times are read as ${read}.`
      : `No time zone is known for ${city}. Its times are read as ${read} unless you choose another.`
  return { text, keep: `Read as ${read}` }
}
