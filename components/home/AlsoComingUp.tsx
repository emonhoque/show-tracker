'use client'

import Link from '@/components/PressLink'
import { formatInTimeZone } from 'date-fns-tz'
import { ExternalLink } from 'lucide-react'
import { ActionButton } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import {
  currentDay, planAnswers, planClock, planDates, planDayCount, planStatus, planTicket, planTicketAction, remainingDays,
} from '@/lib/dashboard/selection'
import type { GoingByShow, Loaded, Plan } from '@/lib/dashboard/types'
import { useIsMobileDevice } from '@/lib/hooks/browser-state'
import { SHOW_TIME_ZONE } from '@/lib/show-calendar'
import { monthLabel } from '@/lib/show-months'
import { GoingLine } from './GoingLine'
import { HomeArtwork } from './HomeArtwork'
import { SectionHeader } from './SectionHeader'

interface AlsoComingUpProps {
  /** One to four, in time order. */
  plans: readonly Plan[]
  /** The months of the plans after those. */
  months: ReadonlyArray<{ month: string; count: number }>
  now: Date
  going: Promise<Loaded<GoingByShow>>
}

/**
 * The next plans beside the lead show. The list is as tall as the lead card whatever it holds: with one or two plans each is written out
 * with a larger poster and who is going; with more, each is a dated row. The months after them open Shows at that month.
 */
export function AlsoComingUp({ plans, months, now, going }: AlsoComingUpProps) {
  const more = months.reduce((sum, { count }) => sum + count, 0)
  return (
    <section className="home-side" aria-labelledby="home-side-title">
      <SectionHeader id="home-side-title" title="Also coming up" href="/shows" linkLabel="All shows" secondaryHref="/shows?view=calendar" secondaryLabel="Calendar" />
      <ul className="home-plans" data-count={plans.length}>
        {plans.map((plan) => <PlanRow key={plan.id} plan={plan} now={now} going={plans.length < 3 ? going : null} />)}
      </ul>
      {more > 0 && (
        <p className="home-months">
          <b>{more} more</b>
          {months.map(({ month, count }) => (
            <Link key={month} href={`/shows?month=${month}`} prefetch={false} aria-label={`${monthLabel(month)}, ${count} ${count === 1 ? 'plan' : 'plans'}`}>
              {monthLabel(month).slice(0, 3)} <small>{count}</small>
            </Link>
          ))}
        </p>
      )}
    </section>
  )
}

function PlanRow({ plan, now, going }: { plan: Plan; now: Date; going: AlsoComingUpProps['going'] | null }) {
  const mobile = useIsMobileDevice()
  const day = currentDay(plan, now)!
  const part = (pattern: string) => formatInTimeZone(day.startsAt, day.zone ?? SHOW_TIME_ZONE, pattern)
  const last = plan.days[plan.days.length - 1], days = planDayCount(plan)
  const tentative = planStatus(plan, now) !== 'going'
  const ticket = planTicket(plan, now), tickets = planTicketAction(plan, now, { mobile })
  const missing = ticket?.secured === false
  return (
    <li className="home-plan">
      <Link href={plan.href} className="home-plan-link" prefetch={false}>
        <span className="home-plan-day" aria-hidden="true">
          <span>{part('MMM')}</span>
          <b>{part('d')}</b>
          <span>{days > 1 && last !== day ? `to ${formatInTimeZone(last.startsAt, last.zone ?? SHOW_TIME_ZONE, 'd')}` : part('EEE')}</span>
        </span>
        <span className="home-plan-poster"><HomeArtwork src={plan.artworkUrl} size="row" art={{ id: day.id, title: plan.title, venue: day.venue, city: day.city }} /></span>
        <span className="home-plan-body">
          {/* One date for everyone: the column or the line above shows it, and a screen reader gets it here at every size. */}
          <time dateTime={day.startsAt} className="sr-only">{planDates(plan, now)}</time>
          <span className="home-plan-date" aria-hidden="true">{planDates(plan, now)}</span>
          <span className="home-plan-title">{plan.title}</span>
          <span className="home-plan-time">{days > 1 ? planAnswers(plan, now) ?? `${days} days` : planClock(day)}</span>
          <span className="home-plan-place">{day.venue}, {day.city}</span>
          <span className="home-plan-tags">
            <Badge variant={tentative ? 'warning' : 'success'} dot>{tentative ? 'Maybe' : 'Going'}</Badge>
            {missing && <Badge variant="neutral">No ticket yet</Badge>}
          </span>
          {going && <GoingLine going={going} showIds={remainingDays(plan, now).map(({ id }) => id)} />}
        </span>
      </Link>
      {missing && tickets?.kind === 'purchase' && (
        <ActionButton asChild className="home-plan-buy">
          <a href={tickets.href} target="_blank" rel="noopener noreferrer" aria-label={`Buy tickets for ${plan.title}`}>Buy<ExternalLink aria-hidden="true" /></a>
        </ActionButton>
      )}
    </li>
  )
}
