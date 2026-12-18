'use client'

import { Badge } from '@/components/ui/badge'
import { IdentityThumb } from '@/components/ui/identity-row'
import { boardOf, clockParts, type Board } from '@/lib/companion/board'
import { clockOf } from '@/lib/companion/schedule'
import type { CompanionWindow } from '@/lib/companion/lifecycle'
import type { ScheduleItem } from '@/lib/companion/schedule'

/*
 * The top of a companion: the poster tints the card (companion.css), the show's name and when, the day switch for a
 * festival, the big "now" block, and the member's ticket strip along the foot. The poster only ever supplies an accent
 * (lib/companion/accent.ts); every surface, radius and control is the application's own.
 */

export function CompanionHero({ poster, posterKind = 'show', title, venue, when, links, days, board, tickets }: {
  poster: string | null | undefined
  posterKind?: 'show' | 'group'
  title: string
  venue: string
  /** The day and times, as short facts that never wrap mid-fact. */
  when: readonly string[]
  links: React.ReactNode
  /** Festival Mode: the day switch, under the title. */
  days?: React.ReactNode
  board: React.ReactNode
  tickets: React.ReactNode
}) {
  return (
    <header className="companion-hero">
      <div className="companion-hero-top">
        <IdentityThumb src={poster} kind={posterKind} size={96} className="companion-hero-poster" />
        <div className="companion-hero-info">
          <h1 className="companion-title">{title}</h1>
          <p className="text-sm text-muted-foreground">{venue}</p>
          <p className="companion-when">{when.map((fact) => <span key={fact}>{fact}</span>)}</p>
          <p className="companion-links">{links}</p>
        </div>
      </div>
      {days && <div className="companion-hero-days">{days}</div>}
      <div className="companion-hero-board">{board}</div>
      <div className="companion-hero-tickets">{tickets}</div>
    </header>
  )
}

const stageOf = (stage: string | null) => (stage ? ` (${stage})` : '')

function Next({ next }: { next: { label: string; stage: string | null; startsAt: string } | null }) {
  if (!next) return null
  return (
    <p className="companion-next">
      <span className="companion-next-label">Next up</span>
      <b>{next.label}{stageOf(next.stage)}</b>
      <span>at {clockOf(next.startsAt)}</span>
    </p>
  )
}

/**
 * What is happening now, in one block: a countdown on the day, the set that is on, or the quiet hand-off in between.
 * `dayText` names the day before the window opens ("Fri, Dec 18").
 */
export function CompanionBoard({ start, window, schedule, now, dayText }: {
  start: string
  window: CompanionWindow
  schedule: readonly ScheduleItem[]
  now: Date
  dayText: string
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
        <p className="companion-board-label" aria-live="polite">This show is over. Thanks for going.</p>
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
          <Next next={board.next} />
        </div>
      </div>
    )
  }
  if (board.kind === 'between') {
    return (
      <div className="companion-board">
        <p className="companion-board-label" aria-live="polite">The show is on.</p>
        {board.next
          ? <Next next={board.next} />
          : <p className="text-sm text-muted-foreground">That was the last published set.</p>}
      </div>
    )
  }
  const [first] = board.current
  const several = board.current.length > 1
  return (
    <div className="companion-board">
      <p className="companion-board-label" aria-live="polite">
        <Badge variant="success">On now</Badge>
        {several ? ` across ${new Set(board.current.map((set) => set.stage)).size} stages` : first.stage ? ` ${first.stage}` : ''}
      </p>
      {several ? (
        <div className="companion-onnow-list">
          {board.current.map((set) => (
            <p key={`${set.label}-${set.stage}`} className="companion-onnow-name">
              {set.label}
              <small>{set.stage ? `${set.stage} · ` : ''}{set.endsAt ? `until ${clockOf(set.endsAt)}` : 'on now'}</small>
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
                {first.elapsed} of {first.total} min{first.endsAt ? ` · ends ${clockOf(first.endsAt)}` : ''}
                {board.next ? ` · Next: ${board.next.label}${stageOf(board.next.stage)} at ${clockOf(board.next.startsAt)}` : ''}
              </p>
            </>
          )}
          {(first.total === null || first.elapsed === null) && board.next && <Next next={board.next} />}
        </>
      )}
    </div>
  )
}
