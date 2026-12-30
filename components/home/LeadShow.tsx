'use client'

import { useRef } from 'react'
import Link from '@/components/PressLink'
import { ExternalLink, MicVocal, Tent, Ticket, TicketCheck } from 'lucide-react'
import { useAvailable } from '@/components/features/FeatureVisibility'
import { useCompanionAccent } from '@/components/companion/useCompanionAccent'
import { Badge } from '@/components/ui/badge'
import { Button, ActionButton } from '@/components/ui/button'
import { showCompanionPath } from '@/lib/companion/navigation'
import { clockOf } from '@/lib/companion/schedule'
import {
  companionOpen, currentDay, planAnswers, planClock, planDates, planDayCount, planStatus, planTicket, planTicketAction, planTiming, remainingDays,
} from '@/lib/dashboard/selection'
import type { GoingByShow, Loaded, Plan } from '@/lib/dashboard/types'
import { useIsMobileDevice } from '@/lib/hooks/browser-state'
import { GoingLine } from './GoingLine'
import { HomeArtwork } from './HomeArtwork'
import { HomeRsvp } from './HomeRsvp'
import { useFocusReturn } from './useFocusReturn'

/**
 * The show Home opens on: how soon it is, what and where, who is going, and the one thing this moment calls for. That is Concert Day or
 * Festival Mode while it is open, a ticket while the member has said they have none, an answer to a Maybe, and otherwise the show itself.
 * The poster tints the card softly, the way it tints the show's own page. `alone`: there is no list beside it, so it takes the width.
 */
export function LeadShow({ plan, now, going, alone }: { plan: Plan; now: Date; going: Promise<Loaded<GoingByShow>>; alone: boolean }) {
  const root = useRef<HTMLElement>(null)
  useFocusReturn(root)
  const mobile = useIsMobileDevice()
  const day = currentDay(plan, now)!
  const accent = useCompanionAccent(plan.artworkUrl, day.id)
  const tentative = planStatus(plan, now) !== 'going'
  const days = planDayCount(plan)
  // Festival Mode, or without it the day's own Concert Day page; neither, and the card offers the show itself.
  const concertDay = useAvailable('concert_day'), festivalMode = useAvailable('festival_mode') && plan.festival
  const open = companionOpen(plan, now) && (festivalMode || concertDay)
  const ticket = planTicket(plan, now)
  const tickets = planTicketAction(plan, now, { mobile })
  const answers = planAnswers(plan, now)
  const clock = planClock(day)
  const buying = !open && !tentative && ticket?.secured === false && tickets?.kind === 'purchase'
  const several = remainingDays(plan, now).length > 1
  const timetable = plan.days.length === 1 && day.window.opensAt <= now.toISOString() ? day.timetable : undefined

  const ticketLink = tickets && (
    <a href={tickets.href} target="_blank" rel="noopener noreferrer"><ExternalLink aria-hidden="true" />{tickets.label}</a>
  )
  return (
    <article ref={root} className="home-lead" data-alone={alone ? '' : undefined} data-status={tentative ? 'maybe' : 'going'} style={accent} aria-labelledby="home-lead-title">
      <Link href={plan.href} className="home-lead-poster" tabIndex={-1} aria-hidden="true">
        <HomeArtwork src={plan.artworkUrl} size="lead" art={{ id: day.id, title: plan.title, venue: day.venue, city: day.city }} />
      </Link>

      <div className="home-lead-main">
        <p className="home-timing">{planTiming(plan, now)}</p>
        <h2 id="home-lead-title" className="home-lead-title">{plan.title}</h2>
        <p className="home-lead-date"><time dateTime={day.startsAt}>{planDates(plan, now, true)}{days === 1 && clock && <><span className="home-sep"> &middot; </span><span className="home-nowrap">{clock}</span></>}</time></p>
        <p className="home-lead-place">{day.venue}, {day.city}</p>
        {(days > 1 || plan.acts) && <p className="home-lead-acts">{[days > 1 && `${days} days`, plan.acts].filter(Boolean).join(', ')}</p>}
      </div>

      {timetable && (
        <ol className="home-times" aria-label="Times">
          {timetable.map((entry, index) => <li key={index}><b>{clockOf(entry.startsAt, day.zone)}</b> {entry.label}</li>)}
        </ol>
      )}

      <div className="home-lead-foot">
        {(!tentative || several || ticket || answers) && (
          <p className="home-answer">
            {answers ? <b>{answers}</b> : (!tentative || several) && <Badge variant={tentative ? 'warning' : 'success'} dot>{tentative ? 'Maybe' : 'Going'}</Badge>}
            {ticket && <span className="home-ticket" data-secured={ticket.secured ? '' : undefined}>{ticket.secured ? <TicketCheck aria-hidden="true" /> : <Ticket aria-hidden="true" />}{ticket.label}</span>}
          </p>
        )}
        <GoingLine going={going} showIds={remainingDays(plan, now).map(({ id }) => id)} avatars />
        {tentative && !several && <HomeRsvp key={`${day.id}:${day.status}`} day={day} now={now} />}
        <div className="home-lead-actions">
          {open ? (
            <Button asChild><Link href={festivalMode || !plan.festival ? plan.companionHref : showCompanionPath(day)}>{festivalMode ? <><Tent aria-hidden="true" />Open Festival Mode</> : <><MicVocal aria-hidden="true" />Open Concert Day</>}</Link></Button>
          ) : buying ? <Button asChild>{ticketLink}</Button>
            : tentative && several ? <Button asChild><Link href={plan.href}>Answer each day</Link></Button>
              : !tentative && <Button asChild><Link href={plan.href}>View show</Link></Button>}
          {(tentative && !several) || buying || open ? <ActionButton asChild><Link href={plan.href}>View show</Link></ActionButton> : null}
          {ticketLink && !buying && <ActionButton asChild>{ticketLink}</ActionButton>}
        </div>
      </div>
    </article>
  )
}
