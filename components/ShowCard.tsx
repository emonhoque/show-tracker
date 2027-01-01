'use client'

import { useState, useEffect, useId } from 'react'
import Link from '@/components/PressLink'
import type { Show, RSVPSummary } from '@/lib/types'
import { goesAhead } from '@/lib/show-lifecycle'
import { dateInstead, statusLabel } from '@/lib/show-lifecycle-text'
import { ShowStatusBadge } from '@/components/ShowStatus'
import { formatUserTime, formatShowClock, formatDaysUntilShow } from '@/lib/time'
import { ShowPoster } from '@/components/ShowPoster'
import { ShowDay } from '@/components/ShowDay'
import { cn } from '@/lib/utils'
import { LINEUP_PREVIEW, ShowLineup } from '@/components/ShowLineup'
import { useShowInteractions } from '@/lib/hooks/use-show-interactions'
import { ShowRsvp } from '@/components/ShowRsvp'
import { ArtistsSeenPrompt } from '@/components/ArtistsSeen'
import { ShowActions, ShowActionsMenu } from '@/components/ShowActions'
import { ShowAttendance } from '@/components/ShowAttendance'
import { isCompactCardSurfaceClick } from '@/lib/compact-show-card'
import { DuplicateShowDialog } from '@/components/DuplicateShowDialog'
import { TicketEditorDialog } from '@/components/TicketEditorDialog'
import { TicketPriceQuestion } from '@/components/TicketPriceQuestion'
import { TicketQuestion } from '@/components/TicketQuestion'
import { TicketStatusLine } from '@/components/TicketStatusLine'
import { ShowGuests } from '@/components/ShowGuests'
import type { MyTicket } from '@/lib/tickets'
import { showPlace } from '@/lib/place-label'
import { seriesPath } from '@/lib/show-share'
import { venuePath } from '@/lib/entities'
import { useRemembered } from '@/lib/page-memory'
import { useOnceOpen } from '@/lib/hooks/use-once-open'
import { Badge } from '@/components/ui/badge'

interface ShowCardProps {
  show: Show
  isPast: boolean
  rsvps: RSVPSummary
  isAdmin?: boolean
  mayRecycle?: boolean
  onEdit?: (show: Show) => void
  onDelete?: (showId: string) => void
  /** Administrators: opens the dialog that postpones, cancels, reschedules or restores the show. */
  onChangeStatus?: (show: Show) => void
  onRSVPUpdate?: (status: NonNullable<Show['myStatus']> | null) => void | Promise<void>
  onDuplicate?: (show: Show) => void
  onAddMerch?: (show: Show) => void
  /** Called with the member's stored ticket record after the question or the editor saves it. */
  onTicketUpdate?: (ticket: MyTicket) => void | Promise<void>
  compact?: boolean
  /** The canonical show page. The title links to it (Detailed and expanded Compact) and the actions menu offers it. Omit on the show page itself. */
  detailHref?: string
  /** `h1` on the show page, `h3`/`h4` under entity detail headings. */
  headingLevel?: 'h1' | 'h2' | 'h3' | 'h4'
  /** Hide the "Part of <series>" link where the surrounding page already names the series (series card, series page). */
  hideSeries?: boolean
  /** Hide the venue line where the surrounding page is the venue's own. */
  hideVenue?: boolean
  /** On the Shows list, where there is room: the date in a column of its own beside the poster. The list's heading names the month; `month` adds it, for a date in a group that can stand under another one. */
  dateColumn?: 'day' | 'month'
  /** Optional billing pill shown on collapsed cards on an artist detail page. */
  billing?: string | null
  /** A collapsed card shows attendance as one line of counts (an event group's history, or a large crowd). */
  attendanceSummary?: boolean
  /** Offers "Remove from group" in the actions menu when the card is on the series page. */
  onRemoveFromSeries?: (show: Show) => void
  /** Called after the member saves Artists Seen for this show. */
  onArtistsSeenSaved?: () => void
  /** Called with the member's saved guest count (FT-0315, 0 for none). Without it the card offers no guest control. */
  onGuestsUpdate?: (guests: number) => void | Promise<void>
  /** Where the overflow menu stands, from a page that knows its width (`row` from 760px). By default both places have it and CSS shows one. */
  menuPlace?: 'top' | 'row'
}

export function ShowCard({ show, isPast: started, rsvps, isAdmin = false, mayRecycle = isAdmin, onEdit, onDelete, onChangeStatus, onRSVPUpdate, onDuplicate, onAddMerch, onTicketUpdate, compact, detailHref, headingLevel = 'h2', hideSeries = false, hideVenue = false, dateColumn, billing = null, attendanceSummary = false, onRemoveFromSeries, onArtistsSeenSaved, onGuestsUpdate, menuPlace }: ShowCardProps) {
  // A postponed show is still to come, whatever its old date. `went`: it is over and took place (FT-0293).
  const happening = Boolean(show.ongoingUntil)
  const isPast = (started || happening) && show.lifecycle_status !== 'postponed'
  const goes = goesAhead(show), went = isPast && goes, cancelled = show.lifecycle_status === 'cancelled'
  const {
    loading, userStatus, ticket, showQuestion, priceQuestion, closePriceQuestion, ticketEdited, guests, guestOffer, communityRef,
    handleRSVP, answerTicketQuestion, handleCopyShowInfo, handleCopyLineup, handleCopyLink, duplicate,
    ticketEditorOpen, setTicketEditorOpen, openTicketEditor, restoreTicketFocus,
  } = useShowInteractions({ show, isPast, onRSVPUpdate, onTicketUpdate, onGuestsUpdate, onDuplicate })
  const ticketEditorMounted = useOnceOpen(ticketEditorOpen)
  const duplicateMounted = useOnceOpen(duplicate.open)
  const [isHighlighted, setIsHighlighted] = useState(false)
  // An opened Compact card is still open after Back, on pages that remember their state.
  const [inlineExpanded, setInlineExpanded] = useRemembered(`card:${show.id}`, false)

  // Reset inline expansion when leaving compact mode so cards start collapsed
  // next time. Adjusted during render (not in an effect) per the React docs'
  // "reset state when a prop changes" pattern, since it only needs to run
  // when `compact` itself changes, not after every commit.
  const [prevCompact, setPrevCompact] = useState(compact)
  if (compact !== prevCompact) {
    setPrevCompact(compact)
    if (!compact) setInlineExpanded(false)
  }

  // Check if this show should be highlighted (linked from URL hash)
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined
    const checkHash = () => {
      if (window.location.hash === `#show-${show.id}`) {
        setIsHighlighted(true)
        // Remove highlight after animation
        clearTimeout(timer)
        timer = setTimeout(() => setIsHighlighted(false), 2000)
      }
    }
    checkHash()
    window.addEventListener('hashchange', checkHash)
    return () => {
      clearTimeout(timer)
      window.removeEventListener('hashchange', checkHash)
    }
  }, [show.id])

  const Heading = headingLevel
  const titleId = useId()
  const collapsed = compact && !inlineExpanded
  const toggleExpanded = () => setInlineExpanded(expanded => !expanded)
  const dateLabel = formatUserTime(show.date_time, '', show.venue_time_zone)
  const time = formatShowClock(show.date_time, show.time_local, show.venue_time_zone)
  const countdown = isPast || !goes ? null : formatDaysUntilShow(show.date_time)
  const artists = show.show_artists ?? []
  const openers = artists.filter(artist => artist.position !== 'Headliner').map(artist => artist.artist)
  const lineupSummary = [...openers.slice(0, LINEUP_PREVIEW), ...(openers.length > LINEUP_PREVIEW ? [`${openers.length - LINEUP_PREVIEW} more`] : [])].join(' · ')
  // One set of menu props for both placements: beside the title on phone widths, in the action row from 760px
  // (MAINT-07.4). CSS shows exactly one of them (or `menuPlace` says which to draw), so the items and their conditions are identical.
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
    detailHref,
    onRemoveFromSeries,
  }
  return (
    <article
      id={'show-' + show.id}
      aria-labelledby={titleId}
      className={cn('show-row', isHighlighted && 'ring-2 ring-primary ring-offset-2 ring-offset-background')}
      data-collapsed={collapsed ? '' : undefined}
      data-compact={compact ? '' : undefined}
      onClick={compact ? event => {
        if (isCompactCardSurfaceClick(event)) toggleExpanded()
      } : undefined}
    >
      <div className="show-lead">
        {dateColumn && show.lifecycle_status !== 'postponed' && <ShowDay dateTime={show.date_time} venueZone={show.venue_time_zone} withMonth={dateColumn === 'month'} time={time} note={countdown ?? statusLabel(show, !isPast)} />}
        <ShowPoster src={show.poster_url} title={show.title} id={show.id} venue={show.venue} city={showPlace(show)} />
      </div>
      <div className="show-info">
        <div className="show-event">
          {/* One order at every width and for every poster (FC-050): title, venue and city, then the date and time
              together and the countdown. Nothing about the date is drawn over the artwork. */}
          <header className="show-summary">
            <div className="show-title-row">
              <Heading id={titleId} className="show-title">
                {detailHref && !collapsed ? <Link href={detailHref} className="show-title-link" prefetch={false}>{show.title}</Link> : show.title}
                {went && !happening && <span className="show-past-label">Past</span>}
                {happening && <Badge variant="info" className="ml-1.5 align-middle">Happening now</Badge>}
                <ShowStatusBadge show={show} className="ml-1.5 align-middle" />
              </Heading>
              {!collapsed && menuPlace !== 'row' && <div className="show-menu-top"><ShowActionsMenu {...menu} placement="top" /></div>}
            </div>
            {!hideVenue && (
              <p className="show-venue">
                {show.venue_id && !collapsed
                  ? <Link href={venuePath({ id: show.venue_id, slug: show.venue_slug })} className="show-venue-link" prefetch={false}>{show.venue}</Link>
                  : show.venue} · {showPlace(show)}
              </p>
            )}
            <p className="show-when">
              {goes ? (
                <time className="show-date" dateTime={show.date_time}>
                  {dateLabel}{time && <>, <span className="whitespace-nowrap">{time}</span></>}
                </time>
              ) : <span className="show-date" data-off="">{dateInstead(show)}</span>}
              {countdown && <span className="show-countdown">{countdown}</span>}
            </p>
            {!collapsed && !hideSeries && show.series && (
              <p className="show-series">Part of <Link href={seriesPath(show.series)} className="show-series-link" prefetch={false}>{show.series.name}</Link></p>
            )}
            {collapsed && lineupSummary && <p className="show-venue">feat. {lineupSummary}</p>}
            {collapsed && billing && <p className="show-billing">Billed: {billing}</p>}
          </header>

          {!collapsed && (artists.length > 0 || show.notes) && (
            <div className="show-lineup">
              {artists.length > 0 && <ShowLineup artists={artists} />}
              {show.notes && <p className="mt-2 whitespace-pre-wrap break-words text-sm text-muted-foreground">{show.notes}</p>}
            </div>
          )}
        </div>

        <div className="show-community">
          <ShowAttendance rsvps={rsvps} isPast={went} variant={collapsed ? (attendanceSummary ? 'summary' : 'compact') : 'detailed'} />
        </div>

        {/* The action bar (FT-0376): the member's answer and the show's direct actions on one line where they fit, the
            ticket and guests beneath. */}
        <div className="show-bar" ref={communityRef}>
          <ShowRsvp
            title={show.title}
            isPast={isPast}
            status={userStatus}
            loading={loading}
            closed={cancelled}
            onChange={(status) => void handleRSVP(status)}
            actions={<ShowActions {...menu} bar withoutMenu={collapsed || menuPlace === 'top'} hasLineup={artists.length > 0} canRecordArtists={went && userStatus === 'going' && artists.length > 0}
              onArtistsSeenSaved={onArtistsSeenSaved} />}
            expand={compact ? {
              collapsed: !!collapsed,
              label: (collapsed ? 'Expand ' : 'Collapse ') + show.title,
              onToggle: toggleExpanded,
            } : undefined}
          >
            {!isPast && (
              <div className="show-ticket" aria-live="polite">
                {showQuestion && <TicketQuestion onAnswer={answerTicketQuestion} />}
                {priceQuestion && <TicketPriceQuestion key={priceQuestion.endpoint} question={priceQuestion} onClose={closePriceQuestion} />}
                {!collapsed && !showQuestion && (!cancelled || ticket.status) && <TicketStatusLine show={show} ticket={ticket} onEdit={() => openTicketEditor('line')} />}
              </div>
            )}
            {/* A saved count is shown (and editable) on every card; the quiet "Bringing guests?" offer only on the show's own page, which has no link to itself, and right after Going was chosen here. */}
            {guests && userStatus === 'going' && (guests.count > 0 || guestOffer || (!collapsed && !detailHref)) && <ShowGuests title={show.title} {...guests} />}
            {went && <ArtistsSeenPrompt showId={show.id} status={userStatus} isPast={isPast} lineupSize={artists.length} onSaved={onArtistsSeenSaved} />}
          </ShowRsvp>
        </div>
      </div>
      {!isPast && ticketEditorMounted && (
        <TicketEditorDialog open={ticketEditorOpen} onOpenChange={setTicketEditorOpen} show={show} ticket={ticket}
          restoreFocus={restoreTicketFocus}
          onSaved={ticketEdited} />
      )}
      {onDuplicate && !isPast && duplicateMounted && (
        <DuplicateShowDialog open={duplicate.open} onOpenChange={duplicate.onOpenChange} show={show}
          onConfirm={duplicate.onConfirm} loading={loading} error={duplicate.error} />
      )}
    </article>
  )
}
