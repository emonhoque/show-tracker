'use client'

import { useEffect, useId, useRef, useState } from 'react'
import { ChevronDown } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { IdentityThumb } from '@/components/ui/identity-row'
import { Skeleton } from '@/components/ui/skeleton'
import { boardOf, clockParts, type Board } from '@/lib/companion/board'
import { keepEndTogether, remainingParts } from '@/lib/companion/live'
import { MetaLine } from '@/components/companion/MetaLine'
import { clockOf } from '@/lib/companion/schedule'
import type { CompanionWindow } from '@/lib/show-lifecycle'
import type { ScheduleItem } from '@/lib/companion/schedule'

/*
 * The top of a companion: the poster tints the card (companion.css), the show's name and when, the day switch for a
 * festival, the big "now" block, and the member's ticket strip along the foot. The poster only ever supplies an accent
 * (lib/companion/accent.ts); every surface, radius and control is the application's own.
 */

/** A block that opens and closes smoothly (grid rows 0fr to 1fr) and, while closed, takes no focus and is hidden from assistive technology. */
function Collapse({ open, children }: { open: boolean; children: React.ReactNode }) {
  return <div className="companion-collapse" data-open={open ? '' : undefined} inert={!open}><div>{children}</div></div>
}

/**
 * Live Mode (FT-0320): `compact` contracts the header to one 44px-tall row (a thumbnail, the title as the button that opens the
 * rest, and, inside the details it opens, the checked "I'm Here" toggle in `arrived`). The venue, times, links and the member's ticket strip stay one tap away in
 * the same header, so the ticket never needs leaving Live Mode; the pre-arrival board and the arrival button fold away.
 */
/** A date or time stays on one line, but a range ("Sat, Dec 19 – Sun, Dec 20") may break at its dash, so a narrow phone column never clips it. */
const keepTogether = (fact: string) => fact.split(' – ').map((part) => part.replace(/ /g, '\u00a0')).join(' – ')

export function CompanionHero({ poster, posterKind = 'show', art, title, mark, venue, when, links, days, board, tickets, arrive, arrived, compact = false }: {
  poster: string | null | undefined
  posterKind?: 'show' | 'group'
  /** The show's id, title, venue and city, for the generated artwork shown when it has no poster (FT-0211). */
  art?: { id?: string | null; title: string; venue?: string | null; city?: string | null }
  title: string
  /** Festival Mode: the festival's logo, beside the title (never in place of it). */
  mark?: React.ReactNode
  venue: string
  /** The day and times, as short facts that never wrap mid-fact. */
  when: readonly string[]
  links: React.ReactNode
  /** Festival Mode: the day switch, under the title. */
  days?: React.ReactNode
  board: React.ReactNode
  tickets: React.ReactNode
  /** The "I'm Here" call, between the board and the ticket strip, before the member has arrived. */
  arrive?: React.ReactNode
  /** Once the member has arrived: the checked "I'm Here" toggle, inside the details the title opens. */
  arrived?: React.ReactNode
  compact?: boolean
}) {
  const [expanded, setExpanded] = useState(false)
  const detailsId = useId()
  const open = !compact || expanded
  // Arriving and undoing take the pressed button away with the layout it belongs to: the keyboard goes to what replaces it.
  const header = useRef<HTMLElement>(null)
  const switched = useRef(false)
  useEffect(() => {
    if (!switched.current) return
    switched.current = false
    header.current?.querySelector<HTMLElement>(compact ? '.companion-title-toggle' : '.companion-arrive-button')?.focus({ preventScroll: true })
  }, [compact])
  const heading = (
    <h1 className="companion-title">
      {compact
        ? (
          <button type="button" className="companion-title-toggle" aria-expanded={expanded} aria-controls={detailsId} onClick={() => setExpanded((value) => !value)}>
            <span>{title}</span><ChevronDown aria-hidden="true" />
          </button>
        )
        : title}
    </h1>
  )
  return (
    <header ref={header} className="companion-hero" data-compact={compact ? '' : undefined}
      onClickCapture={(event) => { switched.current = Boolean((event.target as Element).closest('.companion-arrive-button, .companion-arrived-toggle')) }}>
      <div className="companion-hero-top">
        <IdentityThumb src={poster} kind={posterKind} size={96} className="companion-hero-poster" generated={art} />
        <div className="companion-hero-info">
          {mark ? <div className="companion-title-mark">{mark}{heading}</div> : heading}
          <Collapse open={open}>
            <div id={detailsId} className="companion-hero-extra">
              <p className="text-sm text-muted-foreground">{venue}</p>
              <p className="companion-when">{when.map((fact) => <span key={fact}>{keepTogether(fact)}</span>)}</p>
              <p className="companion-links">{links}</p>
              {compact && arrived}
            </div>
          </Collapse>
        </div>
      </div>
      {days && <div className="companion-hero-days">{days}</div>}
      <div className="companion-hero-board"><Collapse open={!compact}>{board}</Collapse></div>
      {arrive && <div className="companion-hero-arrive"><Collapse open={!compact}>{arrive}</Collapse></div>}
      <div className="companion-hero-tickets"><Collapse open={open}>{tickets}</Collapse></div>
    </header>
  )
}

/** The header that is coming, with the first section under it, so the page does not move when it does. */
export function CompanionLoading({ label, days = false }: { label: string; days?: boolean }) {
  return (
    <div role="status" aria-label={label} className="grid gap-4">
      <h1 className="sr-only">{label}</h1>
      <div className="companion-hero" aria-hidden="true">
        <div className="companion-hero-top">
          <Skeleton className="companion-hero-poster h-[120px] w-24" />
          <div className="companion-hero-info gap-2">
            <Skeleton className="h-8 w-4/5 rounded-chip" />
            <Skeleton className="h-4 w-40 max-w-full rounded-chip" />
            <Skeleton className="h-9 w-32 max-w-full rounded-control" />
          </div>
        </div>
        {days && <div className="companion-hero-days"><Skeleton className="h-11 rounded-control" /></div>}
        <div className="companion-hero-board"><div className="companion-board w-full"><Skeleton className="h-16 rounded-control" /></div></div>
        <div className="companion-hero-tickets"><div className="companion-tickets"><Skeleton className="h-11 rounded-control" /></div></div>
      </div>
      <Skeleton aria-hidden="true" className="h-64 rounded-card" />
    </div>
  )
}

const stageOf = (stage: string | null) => (stage ? ` (${stage})` : '')

function Next({ next, zone }: { next: { label: string; stage: string | null; startsAt: string } | null; zone: string | null | undefined }) {
  if (!next) return null
  return (
    <p className="companion-next">
      <span className="companion-next-label">Next up</span>
      <b>{next.label}{stageOf(next.stage)}</b>
      <span>at {clockOf(next.startsAt, zone)}</span>
    </p>
  )
}

/**
 * What is happening now, in one block: a countdown on the day, the set that is on, or the quiet hand-off in between.
 * `dayText` names the day before the window opens ("Fri, Dec 18").
 */
export function CompanionBoard({ start, zone, window, schedule, now, dayText, went = false, what = 'show' }: {
  start: string
  /** The venue's time zone, null when it has none. */
  zone: string | null | undefined
  window: CompanionWindow
  schedule: readonly ScheduleItem[]
  now: Date
  dayText: string
  /** The member was marked Going, so a show that is over thanks them. */
  went?: boolean
  what?: 'show' | 'day'
}) {
  const board: Board = boardOf(start, window, schedule, now)
  if (board.kind === 'upcoming') {
    return (
      <div className="companion-board">
        <p className="companion-board-label" aria-live="polite">Show day is {dayText}</p>
        <p className="text-sm text-muted-foreground">The countdown to the doors, what is on now and what is next switch on that day.</p>
      </div>
    )
  }
  if (board.kind === 'ended') {
    return (
      <div className="companion-board">
        <p className="companion-board-label" aria-live="polite">This {what} is over.{went ? ' Thanks for going.' : ''}</p>
      </div>
    )
  }
  if (board.kind === 'countdown') {
    const { hours, minutes } = clockParts(board.minutes)
    return (
      <div className="companion-board">
        <p className="companion-board-label" aria-live="polite">{board.label}</p>
        <div className="companion-board-row">
          <p className="companion-clock" role="img" aria-label={`${hours ? `${hours} ${hours === 1 ? 'hour' : 'hours'} ` : ''}${minutes} ${minutes === 1 ? 'minute' : 'minutes'}`}>
            {hours > 0 && <><b aria-hidden="true">{hours}</b><small aria-hidden="true">hr</small></>}
            <b aria-hidden="true">{minutes}</b><small aria-hidden="true">min</small>
          </p>
          <Next next={board.next} zone={zone} />
        </div>
      </div>
    )
  }
  if (board.kind === 'between') {
    return (
      <div className="companion-board">
        <p className="companion-board-label" aria-live="polite">The show is on.</p>
        {board.next
          ? <Next next={board.next} zone={zone} />
          : <p className="text-sm text-muted-foreground">That was the last published set.</p>}
      </div>
    )
  }
  const [first] = board.current
  const several = board.current.length > 1
  return (
    <div className="companion-board">
      <p className="companion-board-label" aria-live="polite">
        <Badge variant="success" className="companion-on-now">On now</Badge>
        {several ? ` across ${new Set(board.current.map((set) => set.stage)).size} stages` : first.stage ? ` ${first.stage}` : ''}
      </p>
      {several ? (
        <div className="companion-onnow-list">
          {board.current.map((set) => (
            <p key={`${set.label}-${set.stage}`} className="companion-onnow-name">
              {set.label}
              <small>{set.stage ? `${set.stage} · ` : ''}{set.endsAt ? `until ${clockOf(set.endsAt, zone)}` : 'on now'}</small>
            </p>
          ))}
        </div>
      ) : (
        <>
          <p className="companion-onnow-name">{first.label}</p>
          {first.total !== null && first.elapsed !== null && (
            <>
              <div className="companion-meter" aria-hidden="true"><i style={{ width: `${(first.elapsed / first.total) * 100}%` }} /></div>
              <p className="companion-meter-caption">
                <MetaLine parts={[
                  ...(first.endsAt
                    ? remainingParts({ minutesRemaining: Math.max(0, Math.ceil((Date.parse(first.endsAt) - now.getTime()) / 60_000)), endsAt: first.endsAt }, zone).map(keepEndTogether)
                    : [`${first.elapsed} of ${first.total} min`]),
                  board.next && `Next: ${board.next.label}${stageOf(board.next.stage)} at ${clockOf(board.next.startsAt, zone)}`,
                ]} />
              </p>
            </>
          )}
          {(first.total === null || first.elapsed === null) && board.next && <Next next={board.next} zone={zone} />}
        </>
      )}
    </div>
  )
}
