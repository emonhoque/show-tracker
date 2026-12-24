'use client'

import { useRef } from 'react'
import Link from '@/components/PressLink'
import { ActionButton } from '@/components/ui/button'
import { planClock, planDates, planDayCount } from '@/lib/dashboard/selection'
import type { GoingByShow, Loaded, Plan } from '@/lib/dashboard/types'
import { GoingLine } from './GoingLine'
import { HomeArtwork } from './HomeArtwork'
import { HomeRsvp } from './HomeRsvp'
import { useFocusReturn } from './useFocusReturn'

/** The community's next shows, for a member with nothing planned: each can be answered here, a festival on its own page, day by day. */
export function CommunityShows({ plans, now: served, going }: { plans: readonly Plan[]; now: string; going: Promise<Loaded<GoingByShow>> }) {
  const root = useRef<HTMLUListElement>(null)
  useFocusReturn(root)
  const now = new Date(served)
  return (
    <ul ref={root} className="home-community">
      {plans.map((plan) => {
        const day = plan.days[0], days = planDayCount(plan), clock = planClock(day)
        return (
          <li key={plan.id}>
            <Link href={plan.href} tabIndex={-1} aria-hidden="true"><HomeArtwork src={plan.artworkUrl} size="row" art={{ id: day.id, title: plan.title, venue: day.venue, city: day.city }} /></Link>
            <div>
              <p className="home-community-date"><time dateTime={day.startsAt}>{planDates(plan, now)}{days === 1 && clock && <> &middot; {clock}</>}</time></p>
              <h3><Link href={plan.href}>{plan.title}</Link></h3>
              <p>{day.venue}, {day.city}</p>
              <GoingLine going={going} showIds={plan.days.map(({ id }) => id)} limit={2} />
              {plan.days.length > 1
                ? <ActionButton asChild className="home-answer-days"><Link href={plan.href}>Answer each day</Link></ActionButton>
                : <HomeRsvp key={`${day.id}:${day.status}`} day={day} now={now} />}
            </div>
          </li>
        )
      })}
    </ul>
  )
}
