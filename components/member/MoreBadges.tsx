'use client'

import { useId, useState } from 'react'
import { ProfileMedal } from '@/components/member/MemberIntro'
import { Button } from '@/components/ui/button'
import type { MemberProfileBadge } from '@/lib/member-profile-read'

/** Every earned achievement that is not already beside the member's name. */
export function MoreBadges({ badges }: { badges: readonly MemberProfileBadge[] }) {
  const [open, setOpen] = useState(false)
  const listId = useId()
  return (
    <section className="member-section" aria-labelledby="member-badges">
      <div className="member-section-head">
        <h2 id="member-badges">{badges.length} more {badges.length === 1 ? 'badge' : 'badges'}</h2>
        <Button type="button" variant="link" aria-expanded={open} aria-controls={listId} onClick={() => setOpen(!open)}>
          {open ? 'Hide details' : badges.length === 1 ? 'What is it for?' : 'What are they for?'}
        </Button>
      </div>
      <ul id={listId} className="member-badges" data-open={open ? '' : undefined}>
        {badges.map((badge) => (
          <li key={badge.id}>
            <ProfileMedal badge={badge} size={56} />
            <span>
              <b>{badge.name}</b>
              {open ? <span>{badge.description}{badge.years.length > 0 && ` ${badge.years.join(', ')}`}</span>
                : badge.years.length > 0 && <span>{badge.years.length} {badge.years.length === 1 ? 'year' : 'years'}</span>}
            </span>
          </li>
        ))}
      </ul>
    </section>
  )
}
