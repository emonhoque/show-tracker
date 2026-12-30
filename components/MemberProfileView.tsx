'use client'

// The community member profile (Phase 6A, DEC-137; redesigned in V2.2). What another member wants to know, in this order: who this is
// and what the two of you share, what they are going to, what else they have earned, and the posters of everything they have been to,
// which comes last because it is the longest. Separate from the private Profile. A section with nothing in it is not there. The Hall of
// Fame (FT-0389) follows who they are: what they chose to be known by.

import { useCallback, useEffect, useRef, useState } from 'react'
import { DetailBackLink } from '@/components/DetailBackLink'
import { ComingUp } from '@/components/member/ComingUp'
import { HallOfFame } from '@/components/member/HallOfFame'
import { useAvailable } from '@/components/features/FeatureVisibility'
import { MemberIntro } from '@/components/member/MemberIntro'
import { MoreBadges, type BadgeList } from '@/components/member/MoreBadges'
import { PosterWall, type WallMemory } from '@/components/member/PosterWall'
import { SharedExperiences, haveSomethingInCommon } from '@/components/member/SharedExperiences'
import type { HallOfFame as Hall } from '@/lib/hall-of-fame'
import type { MemberProfileData, ProfilePlan } from '@/lib/member-profile-read'
import { cameBackHere, listState, restoreScroll, useSaveOnLeave } from '@/lib/navigation-history'
import '@/components/member/member-profile.css'

type Answers = Record<string, ProfilePlan['mine']>
interface Memory { answers: Answers; allPlans: boolean; badgeList: BadgeList; wall: WallMemory | null; scrollY: number }

export function MemberProfileView({ data, isOwner }: { data: MemberProfileData; isOwner: boolean }) {
  const { profile, viewer, totals, shared, badges, wall, unavailable } = data
  /** The viewer's answers given on this page, over the ones it was loaded with. */
  const [answers, setAnswers] = useState<Answers>({})
  const [allPlans, setAllPlans] = useState(false)
  const [badgeList, setBadgeList] = useState<BadgeList>({ open: false, all: null })
  /** The Top Picks as the member last saved it on this page, over the one it was loaded with. */
  const [fame, setFame] = useState<Hall>(data.hallOfFame)
  const wallRef = useRef<{ memory: () => WallMemory; restore: (memory: WallMemory) => void }>(null)
  const topPicks = useAvailable('top_picks')
  const plans = data.plans.map((plan) => (plan.id in answers ? { ...plan, mine: answers[plan.id] } : plan))

  // Return navigation (FC-048, QA-011): the wall's year and pages, the opened plan list and the position come back with Back. Read after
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
      setBadgeList(saved.badgeList)
      if (saved.wall) wallRef.current?.restore(saved.wall)
      restoreScroll(saved.scrollY)
    })
  }, [stateKey, cameBack])
  // Read while the wall is still mounted: its own state is what the member was looking at.
  const lastWall = useRef<WallMemory | null>(null)
  useEffect(() => { lastWall.current = wallRef.current?.memory() ?? null })
  const snapshot = useCallback((scrollY: number): Memory => ({ answers, allPlans, badgeList, wall: wallRef.current?.memory() ?? lastWall.current, scrollY }), [answers, allPlans, badgeList])
  useSaveOnLeave(stateKey, snapshot)

  const together = haveSomethingInCommon(shared, plans)
  return (
    <main id="main-content" tabIndex={-1} className="show-page member-page">
      <DetailBackLink />
      <div className="member-top" data-shared={together ? '' : undefined}>
        <MemberIntro data={data} isOwner={isOwner} note={shared && !together && totals.shows > 0 ? 'No shows together yet' : undefined} />
        {together && <SharedExperiences shared={shared} plans={plans} name={profile.displayName} />}
      </div>
      {!topPicks ? null : unavailable.includes('hallOfFame') ? (isOwner && <p className="member-section member-quiet">Your Top Picks could not be loaded right now.</p>)
        : <HallOfFame hall={fame} member={profile} viewer={viewer} isOwner={isOwner} onSaved={setFame} />}
      {plans.length > 0 && (
        <ComingUp plans={plans} viewer={viewer} all={allPlans} onAll={setAllPlans} onAnswer={(id, mine) => setAnswers((current) => ({ ...current, [id]: mine }))} />
      )}
      {unavailable.includes('badges') && <p className="member-section member-quiet">Badges could not be loaded right now.</p>}
      {badges.more.length > 0 && <MoreBadges memberId={profile.id} badges={badges} list={badgeList} onList={setBadgeList} />}
      {wall.first && <PosterWall ref={wallRef} member={profile} viewer={viewer} years={wall.years} first={wall.first} together={shared?.count ?? 0} />}
    </main>
  )
}
