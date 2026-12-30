'use client'

// The body of the dedicated show page (/shows/[id]). It is the page's own layout, not the list card: one header says what, you and
// who (FT-0379). The poster tints it softly, as it tints Concert Day. It holds the festival's days, the facts, the member's own
// answer and ticket, one row of actions, the lineup and, from a tablet up, everyone's names along its foot; a phone has the names
// right under it. Every behaviour is the list card's: the same interactions hook, RSVP, ticket, guest, attendance and action
// components (DEC-130). Lists keep ShowCard.

import { useEffect, useId, useMemo, useRef, useState } from 'react'
import dynamic from 'next/dynamic'
import Link from '@/components/PressLink'
import { Route, Tent } from 'lucide-react'
import type { MyTicket } from '@/lib/tickets'
import type { RSVPSummary, Show } from '@/lib/types'
import { Badge } from '@/components/ui/badge'
import { ShowActions } from '@/components/ShowActions'
import { ShowAttendance } from '@/components/ShowAttendance'
import { ShowGuests } from '@/components/ShowGuests'
import { ShowLineup } from '@/components/ShowLineup'
import { ShowPoster } from '@/components/ShowPoster'
import { ShowRsvp } from '@/components/ShowRsvp'
import { ReconfirmAnswer, ShowStatusBadge, ShowStatusNotice } from '@/components/ShowStatus'
import { ShowWeatherLine } from '@/components/ShowWeatherLine'
import { SetOfTheNight } from '@/components/SetOfTheNight'
import { useAvailable, useFeature, useStudioParts } from '@/components/features/FeatureVisibility'
import { ArtistsSeen, ArtistsSeenPrompt, useSeenArtists } from '@/components/ArtistsSeen'
import { CorrectionDialog } from '@/components/corrections/ReportCorrection'
import { DuplicateShowDialog } from '@/components/DuplicateShowDialog'
import { TicketEditorDialog } from '@/components/TicketEditorDialog'
import { TicketPriceQuestion } from '@/components/TicketPriceQuestion'
import { TicketQuestion } from '@/components/TicketQuestion'
import { TicketStatusLine } from '@/components/TicketStatusLine'
import { CompanionEntry, CompanionLine } from '@/components/companion/CompanionEntry'
import { useCompanionAccent } from '@/components/companion/useCompanionAccent'
import { useNow } from '@/components/companion/useCompanionNav'
import { companionDoor, editionOfShow, festivalCompanionPath, showCompanionPath } from '@/lib/companion/navigation'
import { venuePath } from '@/lib/entities'
import { useMediaQuery } from '@/lib/hooks/browser-state'
import { useSetOfTheNight } from '@/lib/hooks/use-set-of-the-night'
import { useShowInteractions } from '@/lib/hooks/use-show-interactions'
import { usePageMember } from '@/lib/page-answers'
import { showPlace } from '@/lib/place-label'
import { goesAhead, wasRescheduled } from '@/lib/show-lifecycle'
import { dateInstead, STATUS_LABELS, statusSentence } from '@/lib/show-lifecycle-text'
import { seriesPath, showPath } from '@/lib/show-share'
import { formatDaysUntilShow, formatFestivalDay, formatOpening, formatShowClock, formatUserTime } from '@/lib/time'
import { canHaveForecast } from '@/lib/weather/show-weather'

/** This many people first, on every screen; the rest on request. */
const NAMES_FIRST = 12

/** What the page needs of a festival's other days. */
export type FestivalDay = Pick<Show, 'id' | 'slug' | 'title' | 'date_time' | 'time_local' | 'venue_time_zone' | 'lifecycle_status'>

/** Their code comes only for members with a Journal or Studio; their room is kept meanwhile. */
const NightCard = dynamic(() => import('@/components/journal/NightCard').then((module) => module.NightCard), { ssr: false, loading: () => <div className="show-journal-wait" /> })
const StubRow = dynamic(() => import('@/components/studio/StubRow').then((module) => module.StubRow), { ssr: false, loading: () => <div className="show-journal-wait" /> })

interface ShowOverviewProps {
  show: Show
  rsvps: RSVPSummary
  isPast: boolean
  isAdmin?: boolean
  mayRecycle?: boolean
  onEdit?: (show: Show) => void
  onDelete?: (showId: string) => void
  onChangeStatus?: (show: Show) => void
  onRSVPUpdate?: (status: NonNullable<Show['myStatus']> | null) => void | Promise<void>
  onDuplicate?: (show: Show) => void
  onAddMerch?: (show: Show) => void
  onTicketUpdate?: (ticket: MyTicket) => void | Promise<void>
  onGuestsUpdate?: (guests: number) => void | Promise<void>
  /** Something on the page is for a newer lineup than `show`: the show should be read again. */
  onNewerLineup?: () => void
  /** Every show of this festival day's festival: undefined while it is read, null when it could not be (the page then knows this day alone). */
  festivalDays?: readonly FestivalDay[] | null
  /** The sections under the header: presales and the member's expenses. */
  children?: React.ReactNode
}

export function ShowOverview({
  show, rsvps, isPast: started, isAdmin = false, mayRecycle = isAdmin, onEdit, onDelete, onChangeStatus, onRSVPUpdate, onDuplicate, onAddMerch, onTicketUpdate, onGuestsUpdate, onNewerLineup, festivalDays, children,
}: ShowOverviewProps) {
  // A postponed show is still to come, whatever its old date. `went`: it is over and took place (FT-0293).
  const isPast = started && show.lifecycle_status !== 'postponed'
  const goes = goesAhead(show), went = isPast && goes, cancelled = show.lifecycle_status === 'cancelled'
  const {
    loading, userStatus, ticket, showQuestion, priceQuestion, closePriceQuestion, ticketEdited, guests, communityRef,
    handleRSVP, confirmAnswer, answerTicketQuestion, handleCopyShowInfo, handleCopyLineup, handleCopyLink, duplicate,
    ticketEditorOpen, setTicketEditorOpen, openTicketEditor, restoreTicketFocus,
  } = useShowInteractions({ show, isPast, onRSVPUpdate, onTicketUpdate, onGuestsUpdate, onDuplicate })
  const accent = useCompanionAccent(show.poster_url, show.id)
  const titleId = useId()
  const lineupId = useId()
  const planId = useId()
  const goingId = useId()
  // From here the names stand along the header's foot; on a phone they are a section of their own right under it (shows.css).
  const wide = useMediaQuery('(min-width: 560px)')
  // From here the member's own card is a column beside the lineup, and Set of the Night stands beneath it instead of under the lineup.
  const beside = useMediaQuery('(min-width: 960px)')
  const now = useNow()
  const [reporting, setReporting] = useState(false)

  const artists = show.show_artists ?? []
  const hasLineup = artists.length > 0
  const countdown = isPast || !goes ? null : formatDaysUntilShow(show.date_time, now, show.venue_time_zone)
  const time = formatShowClock(show.date_time, show.time_local, show.venue_time_zone)
  const canRecordArtists = went && userStatus === 'going' && hasLineup
  const concertDay = useAvailable('concert_day'), festivalMode = useAvailable('festival_mode'), nights = useAvailable('set_of_the_night'), weather = useAvailable('weather'), corrections = useAvailable('corrections')
  const journal = useFeature('journal'), { stubs } = useStudioParts(), member = usePageMember()
  const { seen, reload: reloadSeen } = useSeenArtists(show.id, canRecordArtists, show.lineup_revision)
  // After a lineup change the count of the old lineup is not shown while the new one is read.
  const seenProgress = seen && seen.lineupRevision >= (show.lineup_revision ?? 0) ? seen : null

  // Set of the Night (FT-0391): past shows only; read again when the lineup, or which sets the member saw, changes.
  const night = useSetOfTheNight({ showId: show.id, enabled: nights && hasLineup && isPast, lineupRevision: show.lineup_revision, onNewerLineup,
    refresh: `${show.lineup_revision ?? 0}:${show.lifecycle_status ?? ''}:${userStatus ?? ''}:${seen ? [...seen.entries].sort().join() : ''}` })
  const setOfTheNight = nights && hasLineup && isPast && <SetOfTheNight key={show.id} showId={show.id} lineup={artists} night={night} side={beside} />

  const festival = show.series?.type === 'festival' ? show.series : null
  const edition = useMemo(() => (festival && festivalDays ? editionOfShow(festivalDays, show.id) : []), [festival, festivalDays, show.id])
  // A festival day's doorway is its whole edition's: Festival Mode opens with the first day, from every day's page.
  // On a day that is off the doorway only stays where it leads to the festival's other days.
  // Without Festival Mode a day has its own doorway, to its own page.
  const door = concertDay ? companionDoor(festivalMode && edition.length > 0 ? edition : [show], now) : null
  const dayDoor = door && <DayDoor show={show} open={door.open} opensAt={door.opensAt} flush={wide} festivalMode={festivalMode} />
  const menu = {
    show, isPast, isAdmin, mayRecycle, loading,
    onCopyInfo: handleCopyShowInfo,
    onCopyLineup: (show.show_artists?.length ?? 0) > 0 ? handleCopyLineup : undefined,
    onCopyLink: handleCopyLink,
    onEdit,
    onChangeStatus,
    onDuplicate: onDuplicate ? duplicate.request : undefined,
    onAddMerch,
    onDelete,
    onEditTicket: () => openTicketEditor('menu'),
    onReport: corrections ? () => setReporting(true) : undefined,
  }

  const people = (headingHidden: boolean) => (
    <>
      <h2 id={goingId} className={headingHidden ? 'sr-only' : 'show-panel-title'}>{went ? 'Who went' : cancelled ? 'Who answered' : 'Who’s going'}</h2>
      <ShowAttendance rsvps={rsvps} isPast={went} variant="detailed" limit={NAMES_FIRST} />
    </>
  )

  return (
    <article className="show-overview" style={accent} aria-labelledby={titleId}>
      <header className="show-hero">
        {festival && (
          <div className="show-hero-strip">
            <Link href={seriesPath(festival)} className="show-hero-series"><Tent aria-hidden="true" /><span>{festival.name}</span></Link>
            {festivalDays === undefined ? <div className="show-hero-days" data-pending="" aria-hidden="true" />
              : edition.length > 1 && <FestivalDays name={festival.name} days={edition} showId={show.id} />}
          </div>
        )}
        <div className="show-hero-main">
          <div className="show-hero-poster"><ShowPoster src={show.poster_url} title={show.title} id={show.id} venue={show.venue} city={showPlace(show)} /></div>
          <div className="show-hero-info">
            {show.series && !festival && <Link href={seriesPath(show.series)} className="show-hero-series"><Route aria-hidden="true" /><span>{show.series.name}</span></Link>}
            <h1 id={titleId} className="show-hero-title">{show.title}</h1>
            <p className="show-hero-fact">
              {goes ? <time dateTime={show.date_time}>{formatUserTime(show.date_time, '', show.venue_time_zone)}{time && <>, <span className="whitespace-nowrap">{time}</span></>}</time> : dateInstead(show)}
              {' '}{went ? <Badge variant="neutral">Past</Badge> : countdown && <Badge variant="info">{countdown}</Badge>}
              {' '}<ShowStatusBadge show={show} />
            </p>
            {!isPast && wasRescheduled(show) && <p className="show-hero-fact" data-moved="">{statusSentence(show)}</p>}
            <p className="show-hero-fact" data-place="">
              {show.venue_id
                ? <Link href={venuePath({ id: show.venue_id, slug: show.venue_slug })} className="show-venue-link">{show.venue}</Link>
                : show.venue} · {showPlace(show)}
            </p>
          </div>
          <ShowStatusNotice show={show} className="show-hero-status" />
          {weather && !isPast && goes && show.forecast_place && canHaveForecast(show.date_time, now) && (
            <ShowWeatherLine key={`${show.date_time} ${show.venue_id}`} showId={show.id} now={now} />
          )}

          <div className="show-hero-side">
            <section className="show-hero-you show-plan" aria-labelledby={planId} ref={communityRef}>
              <h2 id={planId} className="sr-only">{went ? 'Your night' : 'Your plan'}</h2>
              <ShowRsvp title={show.title} isPast={isPast} status={userStatus} loading={loading} closed={cancelled} onChange={(status) => void handleRSVP(status)}
                actions={canRecordArtists && (
                  <ArtistsSeen showId={show.id} lineupRevision={show.lineup_revision} needsReview={show.artistsSeenReview} progress={seenProgress} onSaved={reloadSeen} />
                )}>
                {!isPast && show.reconfirm && (userStatus === 'going' || userStatus === 'maybe') && <ReconfirmAnswer status={userStatus} loading={loading} onConfirm={() => void confirmAnswer()} />}
                {!isPast && (
                  <div className="show-ticket" aria-live="polite">
                    {showQuestion && <TicketQuestion onAnswer={answerTicketQuestion} />}
                    {priceQuestion && <TicketPriceQuestion key={priceQuestion.endpoint} question={priceQuestion} onClose={closePriceQuestion} />}
                    {!showQuestion && (!cancelled || ticket.status) && <TicketStatusLine show={show} ticket={ticket} onEdit={() => openTicketEditor('line')} />}
                  </div>
                )}
                {guests && userStatus === 'going' && <ShowGuests title={show.title} {...guests} />}
                {went && <ArtistsSeenPrompt showId={show.id} status={userStatus} isPast={isPast} lineupSize={artists.length} onSaved={reloadSeen} />}
              </ShowRsvp>
              {/* A card is made, and a ticket torn, for a show that took place. What exists stays in reach, whatever became of its show since. */}
              {journal && member && userStatus === 'going' && (isPast || !goes || wasRescheduled(show)) && <NightCard key={show.id} member={member} showId={show.id} offered={went} />}
              {stubs && member && userStatus === 'going' && (isPast || !goes || wasRescheduled(show)) && <StubRow key={`stub-${show.id}`} member={member} showId={show.id} offered={went} />}
            </section>
            {beside && setOfTheNight}
          </div>

          <ShowActions {...menu} hasLineup={hasLineup} />

          {/* The day is here: on a phone the doorway goes above the lineup. */}
          {!wide && door?.open && <div className="show-hero-door">{dayDoor}</div>}

          {(hasLineup || show.notes) && (
            <section className="show-hero-bill" aria-labelledby={lineupId}>
              <h2 id={lineupId} className="sr-only">{hasLineup ? 'Lineup' : 'Notes'}</h2>
              {hasLineup && <ShowLineup artists={artists} seen={seen?.entries} />}
              {!beside && setOfTheNight}
              {show.notes && <p className="show-hero-notes">{show.notes}</p>}
            </section>
          )}
        </div>
        {wide && <section className="show-hero-people" aria-labelledby={goingId}>{people(true)}</section>}
        {(wide || !door?.open) && dayDoor}
      </header>
      {!wide && <section className="show-detail-section" aria-labelledby={goingId}>{people(false)}</section>}
      <div className="show-body">{children}</div>
      {!isPast && (
        <TicketEditorDialog open={ticketEditorOpen} onOpenChange={setTicketEditorOpen} show={show} ticket={ticket}
          restoreFocus={restoreTicketFocus}
          onSaved={ticketEdited} />
      )}
      {reporting && <CorrectionDialog kind="show" id={show.id} name={show.title} onEdit={onEdit && (() => onEdit(show))} onClose={() => setReporting(false)} />}
      {onDuplicate && !isPast && (
        <DuplicateShowDialog open={duplicate.open} onOpenChange={duplicate.onOpenChange} show={show}
          onConfirm={duplicate.onConfirm} loading={loading} error={duplicate.error} />
      )}
    </article>
  )
}

/**
 * The other days of the same edition, one tap away. Two shows on one day also say their time. A long festival scrolls sideways,
 * opening on the day the page is about.
 */
function FestivalDays({ name, days, showId }: { name: string; days: readonly FestivalDay[]; showId: string }) {
  const row = useRef<HTMLElement>(null)
  useEffect(() => {
    const here = row.current?.querySelector<HTMLElement>('[aria-current]')
    if (row.current && here) row.current.scrollLeft = here.offsetLeft - (row.current.clientWidth - here.offsetWidth) / 2
  }, [showId, days])
  const labels = days.map((day) => formatFestivalDay(day.date_time, day.venue_time_zone))
  return (
    <nav ref={row} className="show-hero-days" aria-label={`Days of ${name}`}>
      {days.map((day, index) => (
        <Link key={day.id} href={showPath(day)} title={day.title} aria-current={day.id === showId ? 'page' : undefined}>
          {labels[index]}
          {day.lifecycle_status && <small>{STATUS_LABELS[day.lifecycle_status]}</small>}
          {labels.indexOf(labels[index]) !== labels.lastIndexOf(labels[index]) && <small>{formatShowClock(day.date_time, day.time_local, day.venue_time_zone)}</small>}
        </Link>
      ))}
    </nav>
  )
}

/**
 * The way into the day-of page: Concert Day Mode (FT-0172), or Festival Mode for a festival day (FT-0174). One line until it opens,
 * then the full doorway, until a day after the last start. When that is comes from lib/companion/navigation.ts alone.
 */
function DayDoor({ show, open, opensAt, flush, festivalMode }: { show: Show; open: boolean; opensAt: string; flush: boolean; festivalMode: boolean }) {
  const festival = festivalMode && show.series?.type === 'festival' ? show.series : null
  const kind = festival ? 'festival' : 'concert'
  const href = festival ? festivalCompanionPath(festival) : showCompanionPath(show)
  if (!open) return <CompanionLine kind={kind} href={href} opens={formatOpening(opensAt, show.venue_time_zone)} note={festival ? 'The whole timetable, and your plan for every day' : 'Set times, your ticket and the way there'} />
  return <CompanionEntry kind={kind} href={href} open note={festival ? 'The whole festival’s timetable, and your plan for every day.' : 'Countdown, set times, your ticket and the way there.'} flush={flush} />
}
