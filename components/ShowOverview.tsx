'use client'

// The body of the dedicated show page (/shows/[id]). It is the page's own layout, not the list card: a poster-led
// masthead (the poster tints it softly, as it tints Concert Day), the way into Concert Day or Festival Mode on the
// masthead's foot, then the lineup beside the member's own plan. Every behaviour is the list card's: the same
// interactions hook, RSVP, ticket, guest, attendance and action components (DEC-130). Lists keep ShowCard.

import { useId } from 'react'
import Link from 'next/link'
import { CalendarDays, ChevronRight, MapPin, MicVocal, Tent, Users } from 'lucide-react'
import type { MyTicket } from '@/lib/tickets'
import type { RSVPSummary, Show } from '@/lib/types'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { GuestQuestion } from '@/components/GuestQuestion'
import { ShowActions } from '@/components/ShowActions'
import { ShowAttendance } from '@/components/ShowAttendance'
import { ShowGuests } from '@/components/ShowGuests'
import { ShowLineup } from '@/components/ShowLineup'
import { CopyButton } from '@/components/ui/copy-button'
import { ShowPoster } from '@/components/ShowPoster'
import { ShowRsvp } from '@/components/ShowRsvp'
import { TicketEditorDialog } from '@/components/TicketEditorDialog'
import { TicketQuestion } from '@/components/TicketQuestion'
import { TicketStatusLine } from '@/components/TicketStatusLine'
import { useCompanionAccent } from '@/components/companion/useCompanionAccent'
import { festivalCompanionPath, hasCompanionOpened, offersCompanionLink, showCompanionPath } from '@/lib/companion/navigation'
import { venuePath } from '@/lib/entities'
import { useShowInteractions } from '@/lib/hooks/use-show-interactions'
import { formatLineupAsText, seriesPath } from '@/lib/show-share'
import { formatDaysUntilShow, formatShowClock, formatUserTime } from '@/lib/time'

interface ShowOverviewProps {
  show: Show
  rsvps: RSVPSummary
  isPast: boolean
  isAdmin?: boolean
  onEdit?: (show: Show) => void
  onDelete?: (showId: string) => void
  onRSVPUpdate?: (status: NonNullable<Show['myStatus']> | null) => void | Promise<void>
  onDuplicate?: (show: Show) => void
  onAddMerch?: (show: Show) => void
  onTicketUpdate?: (ticket: MyTicket) => void | Promise<void>
  onGuestsUpdate?: (guests: number) => void | Promise<void>
  /** The sections under the lineup: presales and the member's expenses. */
  children?: React.ReactNode
}

export function ShowOverview({
  show, rsvps, isPast, isAdmin = false, onEdit, onDelete, onRSVPUpdate, onDuplicate, onAddMerch, onTicketUpdate, onGuestsUpdate, children,
}: ShowOverviewProps) {
  const {
    loading, userStatus, ticket, showQuestion, guests, showGuestQuestion, answerGuestQuestion, saveGuestQuestion, communityRef,
    handleRSVP, answerTicketQuestion, handleCopyShowInfo, handleCopyLineup, handleCopyLink, handleDuplicate,
    ticketEditorOpen, setTicketEditorOpen, openTicketEditor, restoreTicketFocus,
  } = useShowInteractions({ show, isPast, onRSVPUpdate, onTicketUpdate, onGuestsUpdate, onDuplicate })
  const accent = useCompanionAccent(show.poster_url, show.id)
  const titleId = useId()
  const lineupId = useId()
  const planId = useId()
  const goingId = useId()

  const artists = show.show_artists ?? []
  const hasLineup = artists.length > 0
  const countdown = isPast ? null : formatDaysUntilShow(show.date_time)
  const time = formatShowClock(show.date_time, show.time_local, show.venue_time_zone)
  const going = rsvps.going.length
  const maybe = rsvps.maybe.length
  const crowd = [going > 0 && `${going} ${isPast ? 'went' : 'going'}`, !isPast && maybe > 0 && `${maybe} maybe`].filter(Boolean).join(' · ')
  const menu = {
    show, isPast, isAdmin, loading,
    onCopyInfo: handleCopyShowInfo,
    onCopyLineup: (show.show_artists?.length ?? 0) > 0 ? handleCopyLineup : undefined,
    onCopyLink: handleCopyLink,
    onEdit,
    onDuplicate: onDuplicate ? handleDuplicate : undefined,
    onAddMerch,
    onDelete,
    onEditTicket: () => openTicketEditor('menu'),
  }

  return (
    <article className="show-overview" style={accent} aria-labelledby={titleId}>
      <header className="show-hero">
        <div className="show-hero-main">
          <div className="show-hero-poster"><ShowPoster src={show.poster_url} title={show.title} id={show.id} venue={show.venue} city={show.city} /></div>
          <div className="show-hero-info">
            <div className="show-hero-eyebrow">
              {show.series && <Link href={seriesPath(show.series)} className="show-hero-series">{show.series.name}</Link>}
              {isPast ? <Badge variant="neutral">Past</Badge> : countdown && <Badge variant="info">{countdown}</Badge>}
            </div>
            <h1 id={titleId} className="show-hero-title">{show.title}</h1>
            <ul className="show-hero-facts">
              <li>
                <CalendarDays aria-hidden="true" />
                <time dateTime={show.date_time}>{formatUserTime(show.date_time, '', show.venue_time_zone)}{time && <>, <span className="whitespace-nowrap">{time}</span></>}</time>
              </li>
              <li>
                <MapPin aria-hidden="true" />
                <span>
                  {show.venue_id
                    ? <Link href={venuePath({ id: show.venue_id, slug: show.venue_slug })} className="show-venue-link">{show.venue}</Link>
                    : show.venue} · {show.city}
                </span>
              </li>
              {crowd && <li><Users aria-hidden="true" /><span>{crowd}</span></li>}
            </ul>
            <ShowActions {...menu} hasLineup={hasLineup} canRecordArtists={isPast && userStatus === 'going' && hasLineup} />
          </div>
        </div>
        {offersCompanionLink(show.date_time) && <DayDoor show={show} />}
      </header>

      <div className="show-body">
        <div className="show-main">
          {(hasLineup || show.notes) && (
            <section className="show-detail-section" aria-labelledby={lineupId}>
              <div className="flex items-center justify-between gap-2">
                <h2 id={lineupId} className="show-panel-title">{hasLineup ? 'Lineup' : 'Notes'}</h2>
                {hasLineup && <CopyButton what="Lineup" getText={() => formatLineupAsText(show) ?? ''} variant="ghost" size="sm" />}
              </div>
              {hasLineup && <ShowLineup artists={artists} />}
              {show.notes && <p className={`${hasLineup ? 'mt-3 ' : ''}whitespace-pre-wrap break-words text-sm text-muted-foreground`}>{show.notes}</p>}
            </section>
          )}
          {children}
        </div>

        <aside className="show-side" aria-label="Your plan and who is going" ref={communityRef}>
          <section className="show-detail-section show-plan" aria-labelledby={planId}>
            <h2 id={planId} className="show-panel-title">{isPast ? 'Your night' : 'Your plan'}</h2>
            <ShowRsvp title={show.title} isPast={isPast} status={userStatus} loading={loading} onChange={(status) => void handleRSVP(status)}>
              {!isPast && (
                <div className="show-ticket" aria-live="polite">
                  {showQuestion && <TicketQuestion onAnswer={answerTicketQuestion} />}
                  {showGuestQuestion && <GuestQuestion onAnswer={answerGuestQuestion} onSave={saveGuestQuestion} />}
                  {!showQuestion && <TicketStatusLine show={show} ticket={ticket} onEdit={() => openTicketEditor('line')} />}
                </div>
              )}
              {guests && userStatus === 'going' && !showGuestQuestion && <ShowGuests title={show.title} {...guests} />}
            </ShowRsvp>
          </section>
          <section className="show-detail-section" aria-labelledby={goingId}>
            <h2 id={goingId} className="show-panel-title">{isPast ? 'Who went' : 'Who’s going'}</h2>
            <ShowAttendance rsvps={rsvps} isPast={isPast} variant="detailed" />
          </section>
        </aside>
      </div>
      {!isPast && (
        <TicketEditorDialog open={ticketEditorOpen} onOpenChange={setTicketEditorOpen} show={show} ticket={ticket}
          restoreFocus={restoreTicketFocus}
          onSaved={async (saved) => { await onTicketUpdate?.(saved) }} />
      )}
    </article>
  )
}

/**
 * The way into the day-of page, on the masthead's foot: Concert Day Mode (FT-0172), or Festival Mode for a festival day
 * (FT-0174). Offered until a day after the start, so it says whether the day has opened yet.
 */
function DayDoor({ show }: { show: Show }) {
  const festival = show.series?.type === 'festival'
  const open = hasCompanionOpened(show.date_time)
  const Icon = festival ? Tent : MicVocal
  const name = festival ? 'Festival Mode' : 'Concert Day'
  const href = festival && show.series ? festivalCompanionPath(show.series) : showCompanionPath(show)
  return (
    <div className="show-door" data-open={open ? '' : undefined}>
      <span className="show-door-icon"><Icon aria-hidden="true" /></span>
      <div className="show-door-text">
        <p className="show-door-title">{name}{open && <Badge variant="success" dot>Open</Badge>}</p>
        <p className="show-door-note">
          {festival
            ? 'The whole festival’s timetable, and your plan for every day.'
            : open ? 'Countdown, set times, your ticket and the way there.' : 'Opens on the morning of the show: set times, your ticket and the way there.'}
        </p>
      </div>
      <Button asChild variant={open ? 'default' : 'outline'} className="show-door-button">
        <Link href={href}>Open {name}<ChevronRight aria-hidden="true" /></Link>
      </Button>
    </div>
  )
}
