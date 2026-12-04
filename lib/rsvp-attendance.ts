import type { MemberIdentity, RSVPSummary } from '@/lib/types'

export const rsvpStatusOptions = [
  { value: 'going', label: 'Going', color: 'text-rsvp-going' },
  { value: 'maybe', label: 'Maybe', color: 'text-rsvp-maybe' },
  { value: 'not_going', label: 'Not Going', color: 'text-rsvp-not-going' },
] as const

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
