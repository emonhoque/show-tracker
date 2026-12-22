'use client'

// The community member profile (Phase 6A, DEC-137; redesigned in V2.2). What another member wants to know, in this order: who this is
// and what the two of you share, what they are going to, what else they have earned, and the posters of everything they have been to,
// which comes last because it is the longest. Separate from the private Profile. A section with nothing in it is not there.

import { useCallback, useEffect, useRef, useState } from 'react'
import { DetailBackLink } from '@/components/DetailBackLink'
import { ComingUp } from '@/components/member/ComingUp'
import { MemberIntro } from '@/components/member/MemberIntro'
import { MoreBadges } from '@/components/member/MoreBadges'
import { SharedExperiences, haveSomethingInCommon } from '@/components/member/SharedExperiences'
import type { MemberProfileData, ProfilePlan } from '@/lib/member-profile-read'
import { cameBackHere, listState, restoreScroll, useSaveOnLeave } from '@/lib/navigation-history'
import '@/components/member/member-profile.css'

type Answers = Record<string, ProfilePlan['mine']>
interface Memory { answers: Answers; allPlans: boolean; scrollY: number }

export function MemberProfileView({ data, isOwner }: { data: MemberProfileData; isOwner: boolean }) {
  const { profile, viewer, totals, shared, badges, unavailable } = data
  /** The viewer's answers given on this page, over the ones it was loaded with. */
  const [answers, setAnswers] = useState<Answers>({})
  const [allPlans, setAllPlans] = useState(false)
  const plans = data.plans.map((plan) => (plan.id in answers ? { ...plan, mine: answers[plan.id] } : plan))

  // Return navigation (FC-048, QA-011): the opened plan list and the position come back with Back. Read after
  // hydration (the page is rendered on the server), and only for this member's own page.
  const stateKey = `member:${profile.id}`
  const [cameBack] = useState(cameBackHere)
  // Taken once: the development double mount saves the untouched page in between, which must not replace what was read.
  const taken = useRef(false)
  useEffect(() => {
    if (taken.current) return
    taken.current = true
    const saved = listState.take<Memory>(stateKey, cameBack)
    if (!saved) return
    queueMicrotask(() => {
      setAnswers(saved.answers)
      setAllPlans(saved.allPlans)
      restoreScroll(saved.scrollY)
    })
  }, [stateKey, cameBack])
  const snapshot = useCallback((scrollY: number): Memory => ({ answers, allPlans, scrollY }), [answers, allPlans])
  useSaveOnLeave(stateKey, snapshot)

  const together = haveSomethingInCommon(shared, plans)
  return (
    <main id="main-content" tabIndex={-1} className="show-page member-page">
      <DetailBackLink />
      <div className="member-top" data-shared={together ? '' : undefined}>
        <MemberIntro data={data} isOwner={isOwner} note={shared && !together && totals.shows > 0 ? 'No shows together yet' : undefined} />
        {together && <SharedExperiences shared={shared} plans={plans} name={profile.displayName} />}
      </div>
      {plans.length > 0 && (
        <ComingUp plans={plans} viewer={viewer} all={allPlans} onAll={setAllPlans} onAnswer={(id, mine) => setAnswers((current) => ({ ...current, [id]: mine }))} />
      )}
      {unavailable.includes('badges') && <p className="member-section member-quiet">Badges could not be loaded right now.</p>}
      {badges.more.length > 0 && <MoreBadges badges={badges.more} />}
    </main>
  )
}
