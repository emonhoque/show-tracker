'use client'

import type { ReactNode } from 'react'
import { SIDE_PLAN_LIMIT, planMonths, selectPlans } from '@/lib/dashboard/selection'
import type { GoingByShow, LaterPlan, Loaded, Plan } from '@/lib/dashboard/types'
import { AlsoComingUp } from './AlsoComingUp'
import { LeadShow } from './LeadShow'
import { useHomeClock } from './useHomeClock'

/**
 * The top of Home: the show that leads and the plans beside it. The same rules that drew it on the server are applied again when a show
 * opens, starts or ends while the page is up, so the next show takes over on time, with or without a connection. `empty` is what
 * stands here when there is no plan (left).
 */
export function HomePlans({ plans, later, now: served, going, memories, empty }: {
  plans: readonly Plan[]
  later: readonly LaterPlan[]
  /** The server's time, so the first render in the browser says the same. */
  now: string
  going: Promise<Loaded<GoingByShow>>
  /** On this day, under the next show or under what stands there without one. */
  memories: ReactNode
  empty: ReactNode
}) {
  const now = useHomeClock(served, plans)
  const { lead, others } = selectPlans(plans, now)
  if (!lead) return <>{empty}{memories}</>
  const beside = others.slice(0, SIDE_PLAN_LIMIT)
  return (
    <div className="home-top" data-plans={beside.length}>
      <LeadShow key={lead.id} plan={lead} now={now} going={going} alone={beside.length === 0} />
      {memories}
      {beside.length > 0 && <AlsoComingUp plans={beside} months={planMonths(others.slice(SIDE_PLAN_LIMIT), later, now)} now={now} going={going} />}
    </div>
  )
}
