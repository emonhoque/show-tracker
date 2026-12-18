import type { ScheduleItem } from '@/lib/companion/schedule'
import type { MemberIdentity } from '@/lib/types'

/*
 * A member's plan for a festival day's sets (FT-0174): the sets they plan to see, who else plans each one, and the one
 * action that changes it. A plan is the member's own intention, never attendance, and overlapping plans stay allowed with a
 * warning.
 */

export interface SchedulePlanning {
  viewerId: string
  mine: ReadonlySet<string>
  planners: Readonly<Record<string, ReadonlyArray<MemberIdentity>>>
  busy: ReadonlySet<string>
  onToggle: (item: ScheduleItem, planned: boolean) => void
  /** Offline (FT-0275): the plan is shown, never changed. */
  readOnly?: boolean
}

/** "You and Ava", "Ava, Ben and 3 more": the member first, as "You". */
export function plannerText(planners: ReadonlyArray<MemberIdentity>, viewerId: string): string | null {
  const names = [...planners].sort((a, b) => Number(b.userId === viewerId) - Number(a.userId === viewerId))
    .map((member) => (member.userId === viewerId ? 'You' : member.displayName))
  if (names.length === 0) return null
  if (names.length <= 2) return names.join(' and ')
  return `${names.slice(0, 2).join(', ')} and ${names.length - 2} more`
}
