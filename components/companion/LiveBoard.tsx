'use client'

import { Badge } from '@/components/ui/badge'
import { ArtistArt } from '@/components/companion/ArtistArt'
import { clockOf } from '@/lib/companion/schedule'
import { MetaLine } from '@/components/companion/MetaLine'
import { countdownText, keepEndTogether, remainingParts, type LivePerformance, type LiveState } from '@/lib/companion/live'

/*
 * The live performance block (Live Mode, FT-0320): what is on, how long is left and what comes next, at the top of the page
 * where a thumb reaches it, in large type that reads in the dark. It draws a LiveState (lib/companion/live.ts) and never
 * invents anything: no schedule means no farewell, only the way to add times.
 *
 * Mobile first: one column, the current act as a large card with its picture, a thin progress bar (kept from the earlier
 * board) and the words "64 min remaining · Ends 2:00 AM". Festival days with several stages on at once list each set as its
 * own compact card instead of picking one.
 */


function Current({ performance, compact, zone }: { performance: LivePerformance; compact: boolean; zone: string | null | undefined }) {
  const remaining = remainingParts(performance, zone).map(keepEndTogether)
  return (
    <div className="companion-live-card" data-compact={compact ? '' : undefined}>
      <ArtistArt artwork={performance.artwork} size={compact ? 48 : 72} />
      <div className="companion-live-body">
        <p className="companion-live-name">{performance.label}</p>
        <p className="companion-live-meta">
          <MetaLine parts={remaining.length ? [...remaining, performance.stage] : ['On now', performance.stage]} />
        </p>
        {performance.progress !== null && (
          <div className="companion-meter" role="progressbar" aria-label={`${performance.label} progress`} aria-valuemin={0} aria-valuemax={100}
            aria-valuenow={Math.round(performance.progress * 100)}>
            <i style={{ width: `${performance.progress * 100}%` }} />
          </div>
        )}
      </div>
    </div>
  )
}

function Upcoming({ performance, minutes, lead, zone }: { performance: LivePerformance; minutes?: number; lead: string; zone: string | null | undefined }) {
  return (
    <div className="companion-live-next">
      <ArtistArt artwork={performance.artwork} size={40} />
      <div className="companion-live-body">
        <p className="companion-live-lead">{lead}</p>
        <p className="companion-live-next-name">{performance.label}</p>
        <p className="companion-live-meta">
          <MetaLine parts={[clockOf(performance.startsAt, zone), performance.stage, minutes !== undefined && countdownText(minutes)]} />
        </p>
      </div>
    </div>
  )
}

export function LiveBoard({ state, zone, empty, scope, notice }: {
  state: LiveState
  /** The venue's time zone, null when it has none. */
  zone: string | null | undefined
  /** What to show when no set time is published: the existing guidance and its action. */
  empty: React.ReactNode
  /** Festival: which sets the board follows (all, one stage, my plan). */
  scope?: React.ReactNode
  /** Festival: a short warning, such as an overlap in the member's own plan. */
  notice?: React.ReactNode
}) {
  let body: React.ReactNode
  let label: React.ReactNode
  if (state.kind === 'noschedule') {
    label = null
    body = <div className="companion-live-empty">{empty}</div>
  } else if (state.kind === 'finished') {
    label = null
    body = <p className="companion-live-farewell">That’s all for tonight. Get home safe.</p>
  } else if (state.kind === 'before') {
    label = 'Starting soon'
    body = <Upcoming zone={zone} performance={state.next} minutes={state.minutes} lead="First up" />
  } else if (state.kind === 'between') {
    label = 'Between sets'
    body = <Upcoming zone={zone} performance={state.next} minutes={state.minutes} lead="Up next" />
  } else {
    const several = state.current.length > 1
    label = <><Badge variant="success" className="companion-on-now">On now</Badge>{state.final ? ' · Final set' : several ? ` · ${state.current.length} sets` : ''}</>
    body = (
      <>
        <div className="companion-live-current" data-several={several ? '' : undefined}>
          {state.current.map((performance) => <Current zone={zone} key={performance.id} performance={performance} compact={several} />)}
        </div>
        {state.next && <Upcoming zone={zone} performance={state.next} lead="Next" />}
      </>
    )
  }
  return (
    <section className="companion-live" aria-label="Live performance" data-state={state.kind}>
      {scope}
      {label && <p className="companion-board-label" aria-live="polite">{label}</p>}
      {body}
      {notice}
    </section>
  )
}
