'use client'

import { Fragment, memo, useId, useState, type ReactNode } from 'react'
import { ArrowRight, ChevronDown, ChevronRight, Image as Picture, ShoppingBag, TicketCheck } from 'lucide-react'
import { ProfilePoster } from '@/components/member/ProfilePoster'
import { ArtistChip, AttendeeChip } from '@/components/my-shows/ShowPeople'
import Link from '@/components/PressLink'
import { PosterViewer } from '@/components/PosterViewer'
import { ExpensesSection } from '@/components/ShowExpenses'
import { useFeature } from '@/components/features/FeatureVisibility'
import { ShowStatusBadge } from '@/components/ShowStatus'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { useOnceOpen } from '@/lib/hooks/use-once-open'
import { displayPerformances, performanceText, tagLabel } from '@/lib/lineup-display'
import type { MyShow } from '@/lib/my-shows'
import { useRemembered } from '@/lib/page-memory'
import { showPlace } from '@/lib/place-label'
import { remembered } from '@/lib/remembered'
import { zoneOfShow } from '@/lib/show-calendar'
import { goesAhead } from '@/lib/show-lifecycle'
import { dateInstead } from '@/lib/show-lifecycle-text'
import { showPath } from '@/lib/show-share'
import { formatDaysUntilShow, formatShowClock } from '@/lib/time'

// The day at the venue. One formatter per zone: it costs far more than the date it writes, and a long history has hundreds of rows.
const written = (options: Intl.DateTimeFormatOptions) => {
  const formatIn = remembered((zone: string) => new Intl.DateTimeFormat('en-US', { timeZone: zone, ...options }))
  return (show: Pick<MyShow, 'date_time' | 'venue_time_zone'>) => formatIn(zoneOfShow(show.venue_time_zone)).format(new Date(show.date_time))
}
const weekday = written({ weekday: 'short' }), month = written({ month: 'short' }), day = written({ day: 'numeric' })
const fullDay = written({ weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' })

/** "With Alex, Sam and 3 more": the others who went, the member left out. */
function company(show: MyShow, memberId: string): string | null {
  const names = show.going.filter((other) => other.userId !== memberId).map((other) => other.displayName)
  if (names.length === 0) return null
  if (names.length === 1) return `With ${names[0]}`
  return names.length === 2 ? `With ${names[0]} and ${names[1]}` : `With ${names[0]}, ${names[1]} and ${names.length - 2} more`
}

/** What is still open about a show ahead: when, whether the member is sure, and their ticket. */
function PlanTags({ show }: { show: MyShow }) {
  if (!goesAhead(show)) {
    return (
      <span className="night-tags">
        <ShowStatusBadge show={show} />
        {show.ticket === 'secured' && <Badge variant="neutral"><TicketCheck aria-hidden="true" />Ticket secured</Badge>}
      </span>
    )
  }
  return (
    <span className="night-tags">
      {show.status === 'maybe' && <Badge variant="outline">Maybe</Badge>}
      <Badge variant="info">{show.ongoingUntil ? 'Happening now' : formatDaysUntilShow(show.date_time)}</Badge>
      {show.ticket === 'secured' && <Badge variant="neutral"><TicketCheck aria-hidden="true" />Ticket secured</Badge>}
      {show.ticket === 'not_yet' && show.status === 'going' && <Badge variant="warning">No ticket yet</Badge>}
    </span>
  )
}

interface NightProps {
  show: MyShow
  isPast: boolean
  memberId: string
  /** Wide screens: whether this is the show beside the list, and what chooses it. */
  chosen: boolean
  onChoose: ((id: string) => void) | null
  onAddMerch: (show: MyShow) => void
}

/**
 * One night of My Shows (FT-0385): its day, its poster, where it was, what it was to the member and who else went. It opens in place; from
 * 1024px (`onChoose`) it opens beside the list instead. A row draws again only when something of its own changed.
 */
export const Night = memo(function Night({ show, isPast, memberId, chosen, onChoose, onAddMerch }: NightProps) {
  const [open, setOpen] = useRemembered(`night:${show.id}`, false)
  const panelId = useId()
  const beside = onChoose !== null
  const others = isPast ? company(show, memberId) : null
  return (
    <li className="night focus-inset-stack" data-chosen={beside && chosen ? '' : undefined}>
      <div className="night-row">
        <time className="night-day" dateTime={show.date_time}>
          <span className="sr-only">{fullDay(show)}</span>
          <span aria-hidden="true">{isPast ? weekday(show) : month(show)}</span>
          <b aria-hidden="true">{day(show)}</b>
          {!isPast && <span aria-hidden="true">{weekday(show)}</span>}
        </time>
        <span className="night-poster"><ProfilePoster show={{ ...show, city: showPlace(show) }} sizes="56px" /></span>
        <div className="night-text">
          {/* The button covers the whole row (its ::after). */}
          <h3>
            {beside
              ? <button type="button" onClick={() => onChoose(show.id)} aria-pressed={chosen}>{show.title}</button>
              : <button type="button" onClick={() => setOpen(!open)} aria-expanded={open} aria-controls={open ? panelId : undefined}>{show.title}</button>}
          </h3>
          <p>{show.venue}, {showPlace(show)}</p>
          <NoteLine show={show} />
          {others && <p>{others}</p>}
          {!isPast && <PlanTags show={show} />}
        </div>
        {beside ? <ChevronRight aria-hidden="true" className="night-chevron" /> : <ChevronDown aria-hidden="true" className="night-chevron" data-open={open ? '' : undefined} />}
      </div>
      {!beside && open && <div id={panelId} className="night-inside"><NightDetails show={show} isPast={isPast || Boolean(show.ongoingUntil)} onAddMerch={onAddMerch} /></div>}
    </li>
  )
})

const NoteLine = ({ show }: { show: MyShow }) => (show.note ? <p className="night-note" data-first={show.note.first ? '' : undefined}>{show.note.text}</p> : null)

/** The chosen show beside the list on a wide screen. */
export function ChosenNight({ show, isPast, onAddMerch }: { show: MyShow; isPast: boolean; onAddMerch: (show: MyShow) => void }) {
  const clock = formatShowClock(show.date_time, show.time_local)
  return (
    <>
      <div className="night-head">
        <span className="night-poster" data-large=""><ProfilePoster show={{ ...show, city: showPlace(show) }} sizes="120px" /></span>
        <div className="night-text">
          <h2>{show.title}</h2>
          <p>{dateInstead(show) ?? <>{fullDay(show)}{clock && ` · ${clock}`}</>}</p>
          <p>{show.venue}, {showPlace(show)}</p>
          <NoteLine show={show} />
          {!isPast && <PlanTags show={show} />}
        </div>
      </div>
      <NightDetails key={show.id} show={show} isPast={isPast || Boolean(show.ongoingUntil)} beside onAddMerch={onAddMerch} />
    </>
  )
}

function Part({ title, children }: { title: string; children: ReactNode }) {
  return <section className="night-part"><h4>{title}</h4>{children}</section>
}

function NightDetails({ show, isPast, beside = false, onAddMerch }: { show: MyShow; isPast: boolean; beside?: boolean; onAddMerch: (show: MyShow) => void }) {
  const spending = useFeature('spending'), merch = useFeature('merch')
  const [posterOpen, setPosterOpen] = useState(false)
  const posterMounted = useOnceOpen(posterOpen)
  const clock = formatShowClock(show.date_time, show.time_local)
  // One item per performance, headliners first (FT-0066): a back-to-back set is one item, each of its artists keeping their own chip.
  const sets = displayPerformances(show.show_artists)
  const lineup = [...sets.filter((set) => set.position === 'Headliner'), ...sets.filter((set) => set.position !== 'Headliner')]
  return (
    <>
      {!beside && <p className="night-when">{dateInstead(show) ?? <>{fullDay(show)}{clock && ` · ${clock}`}</>}</p>}
      {lineup.length > 0 && <Part title="Lineup"><div className="night-chips">{lineup.map((set) => {
        const headliner = set.position === 'Headliner'
        if (set.entries.length === 1) return <ArtistChip key={set.key} artist={set.entries[0]} headliner={headliner} tag={set.tag} />
        return (
          <span key={set.key} role="group" aria-label={performanceText(set)} data-b2b="true" className="inline-flex min-w-0 flex-wrap items-center gap-1">
            {set.entries.map((artist, index) => (
              <Fragment key={`${artist.entry_id ?? artist.artist}-${index}`}>
                {index > 0 && <span aria-hidden="true" className="text-xs font-label uppercase text-muted-foreground">b2b</span>}
                <ArtistChip artist={artist} headliner={headliner} tag={tagLabel(artist.set_tag) || null} />
              </Fragment>
            ))}
          </span>
        )
      })}</div></Part>}
      {show.going.length > 0 && <Part title={isPast ? 'Who went' : show.lifecycle_status === 'cancelled' ? 'Who wanted to go' : 'Who’s going'}><div className="night-chips">{show.going.map((member, index) => <AttendeeChip key={(member.userId ?? member.displayName) + index} member={member} />)}</div></Part>}
      {spending && <ExpensesSection showId={show.id} festival={show.festival} headingLevel="h4" />}
      <div className="night-actions">
        <Button asChild variant="outline"><Link href={showPath(show)} prefetch={false}>Show page<ArrowRight aria-hidden="true" /></Link></Button>
        {isPast && merch && <Button type="button" variant="outline" onClick={() => onAddMerch(show)}><ShoppingBag aria-hidden="true" />Add merch</Button>}
        {show.poster_url && <Button type="button" variant="outline" onClick={() => setPosterOpen(true)}><Picture aria-hidden="true" />View poster</Button>}
      </div>
      {show.poster_url && posterMounted && <PosterViewer open={posterOpen} onOpenChange={setPosterOpen} src={show.poster_url} title={show.title} />}
    </>
  )
}
