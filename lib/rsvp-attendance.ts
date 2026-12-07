import type { MemberIdentity, RSVPSummary } from '@/lib/types'

export const rsvpStatusOptions = [
  { value: 'going', label: 'Going', color: 'text-rsvp-going' },
  { value: 'maybe', label: 'Maybe', color: 'text-rsvp-maybe' },
  { value: 'not_going', label: 'Not going', color: 'text-rsvp-not-going' },
] as const

/** What a response is called. A past show is history, so it reads in the past tense; the stored value is the same. */
export function rsvpLabel(status: (typeof rsvpStatusOptions)[number]['value'], isPast: boolean): string {
  if (isPast && status === 'going') return 'Went'
  if (isPast && status === 'not_going') return 'Didn’t go'
  return rsvpStatusOptions.find((option) => option.value === status)!.label
}

export function memberIdentityKey(member: MemberIdentity) {
  return member.userId ?? `legacy:${member.displayName}`
}

export function matchesAttendance(
  rsvps: RSVPSummary,
  statuses: ReadonlySet<string>,
  people: ReadonlySet<string>,
) {
  const allStatuses = statuses.has('all')
  const matchingMembers = rsvpStatusOptions.flatMap(({ value }) =>
    allStatuses || statuses.has(value) ? rsvps[value] : [],
  )
  if (people.size === 0) return allStatuses || matchingMembers.length > 0
  const matchingPeople = new Set(matchingMembers.map(memberIdentityKey))
  return allStatuses
    ? Array.from(people).some((person) => matchingPeople.has(person))
    : Array.from(people).every((person) => matchingPeople.has(person))
}
