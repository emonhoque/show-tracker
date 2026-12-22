'use client'

// The community member profile (Phase 6A, DEC-137; redesigned in V2.2). What another member wants to know, in this order: who this is
// and what the two of you share, what they are going to, what else they have earned, and the posters of everything they have been to,
// which comes last because it is the longest. Separate from the private Profile. A section with nothing in it is not there.

import { DetailBackLink } from '@/components/DetailBackLink'
import { MemberIntro } from '@/components/member/MemberIntro'
import { SharedExperiences, haveSomethingInCommon } from '@/components/member/SharedExperiences'
import type { MemberProfileData } from '@/lib/member-profile-read'
import '@/components/member/member-profile.css'

export function MemberProfileView({ data, isOwner }: { data: MemberProfileData; isOwner: boolean }) {
  const { profile, totals, shared, plans } = data
  const together = haveSomethingInCommon(shared, plans)
  return (
    <main id="main-content" tabIndex={-1} className="show-page member-page">
      <DetailBackLink />
      <div className="member-top" data-shared={together ? '' : undefined}>
        <MemberIntro data={data} isOwner={isOwner} note={shared && !together && totals.shows > 0 ? 'No shows together yet' : undefined} />
        {together && <SharedExperiences shared={shared} plans={plans} name={profile.displayName} />}
      </div>
    </main>
  )
}
