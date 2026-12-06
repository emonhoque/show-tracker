import Link from 'next/link'
import { Avatar } from '@/components/ui/avatar'
import { TicketIndicator } from '@/components/TicketIndicator'
import type { MemberIdentity as Member } from '@/lib/types'
import { memberPath } from '@/lib/entities'

/**
 * A member's avatar and name. With `link`, a member account opens its community profile (Phase 6A); unclaimed
 * historical names have no profile and never link.
 */
export function MemberIdentity({ member, size = 'detailed', showTicket = false, link = false }: {
  member: Member
  size?: 'compact' | 'detailed'
  /** Adds the community ticket-status mark after the name when the member has one (Phase 4A). */
  showTicket?: boolean
  link?: boolean
}) {
  return (
    <span data-slot="member-identity" className="inline-flex min-w-0 max-w-full items-center gap-1.5 align-middle">
      <Avatar name={member.displayName} url={member.avatarUrl} size={size === 'compact' ? 22 : 26}
        className="max-[759.98px]:size-5 text-[0.5625rem] min-[760px]:text-[0.625rem]" />
      {link && member.userId
        ? <Link href={memberPath({ userId: member.userId, username: member.username })} className="member-identity-link min-w-0 [overflow-wrap:anywhere]">{member.displayName}</Link>
        : <span className="min-w-0 [overflow-wrap:anywhere]">{member.displayName}</span>}
      {showTicket && member.ticketStatus && <TicketIndicator status={member.ticketStatus} />}
    </span>
  )
}
