import { Avatar } from '@/components/ui/avatar'
import { TicketIndicator } from '@/components/TicketIndicator'
import type { MemberIdentity as Member } from '@/lib/types'

export function MemberIdentity({ member, size = 'detailed', showTicket = false }: {
  member: Member
  size?: 'compact' | 'detailed'
  /** Adds the community ticket-status mark after the name when the member has one (Phase 4A). */
  showTicket?: boolean
}) {
  return (
    <span data-slot="member-identity" className="inline-flex min-w-0 max-w-full items-center gap-1.5 align-middle">
      <Avatar name={member.displayName} url={member.avatarUrl} size={size === 'compact' ? 22 : 26}
        className="max-[759.98px]:size-5 text-[0.5625rem] min-[760px]:text-[0.625rem]" />
      <span className="min-w-0 [overflow-wrap:anywhere]">{member.displayName}</span>
      {showTicket && member.ticketStatus && <TicketIndicator status={member.ticketStatus} />}
    </span>
  )
}
