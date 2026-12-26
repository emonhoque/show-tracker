import { ordinal } from '@/lib/entity-history'
import type { AttendedFact } from '@/lib/goals'
import type { NightNote } from '@/lib/my-shows'

interface Billed { key: string; name: string }
/** A show still ahead, with who is billed first there. */
export interface AheadShow { id: string; startsAt: string; lead: Billed | null; going: boolean }

/**
 * One line for each night: the artist billed first among those the member saw, by how often they have now seen them, and whether the
 * venue was new. A night without a known artist says it of the venue. A show ahead reads as what it would be: plans the member is going to
 * count towards the next one, a Maybe does not.
 */
export function nightNotes(attended: readonly AttendedFact[], ahead: readonly AheadShow[]): Map<string, NightNote> {
  const notes = new Map<string, NightNote>()
  const seen = new Map<string, number>(), venues = new Map<string, number>()
  const inOrder = <T extends { id: string; startsAt: string }>(shows: readonly T[]) => [...shows].sort((a, b) => Date.parse(a.startsAt) - Date.parse(b.startsAt) || a.id.localeCompare(b.id))
  for (const fact of inOrder(attended)) {
    const people = fact.people ?? []
    for (const { key } of people) seen.set(key, (seen.get(key) ?? 0) + 1)
    const visit = fact.venue ? (venues.get(fact.venue) ?? 0) + 1 : 0
    if (fact.venue) venues.set(fact.venue, visit)
    const [lead] = people
    if (lead) {
      const time = seen.get(lead.key)!
      notes.set(fact.id, { text: `${time === 1 ? `First time seeing ${lead.name}` : `Your ${ordinal(time)} time seeing ${lead.name}`}${visit === 1 ? ', new venue' : ''}`, first: time === 1 })
    } else if (visit) {
      notes.set(fact.id, { text: visit === 1 ? 'Your first time at this venue' : `Your ${ordinal(visit)} time at this venue`, first: visit === 1 })
    }
  }
  for (const { id, lead, going } of inOrder(ahead)) {
    if (!lead) continue
    const time = (seen.get(lead.key) ?? 0) + 1
    if (going) seen.set(lead.key, time)
    notes.set(id, { text: `Would be your ${time === 1 ? 'first' : ordinal(time)} time seeing ${lead.name}`, first: time === 1 })
  }
  return notes
}
