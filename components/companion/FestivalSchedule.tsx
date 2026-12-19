'use client'

import { useCallback, useState } from 'react'
import { ArrowRightLeft, Check, Plus, TriangleAlert } from 'lucide-react'
import { Avatar } from '@/components/ui/avatar'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { ChipGroup, FilterChip } from '@/components/ui/chip'
import { SegmentedControl } from '@/components/ui/segmented-control'
import { ArtistArt } from '@/components/companion/ArtistArt'
import { layoutGrid, layoutTallGrid, PX_PER_MINUTE } from '@/lib/companion/grid'
import { useMediaQuery } from '@/lib/hooks/browser-state'
import { artworkOf, showsTimelineNow } from '@/lib/companion/live'
import { plannerText, type SchedulePlanning } from '@/lib/companion/planning'
import { clockOf, nowAndNext, overlapsOf, sortSchedule, stageChanges, stagesOf, type ScheduleItem } from '@/lib/companion/schedule'
import type { ShowArtist } from '@/lib/types'

/*
 * A festival day's timetable (FT-0174): the stage grid, and the member's own "My day". Members plan the sets they want to
 * see; a plan is an intention, never attendance, and overlapping plans stay allowed with a warning. The grid is a visual
 * layout of the same list every timetable uses: each stage is a labelled group of sets in time order, so a screen reader
 * walks stage by stage. Colour is never the only signal: planned sets carry a check, clashes a warning and its words,
 * and now and next a text tag.
 */

type View = 'grid' | 'day'
type Filter = 'all' | 'mine' | `stage:${string}`
const NO_STAGE = 'Schedule'
// The wide grid's time scale stretches to the page within these limits (pixels per minute); GRID_CHROME is the lane label and borders.
const FIT_MIN = 1.8
const FIT_MAX = 3.6
const GRID_CHROME = 110

export function FestivalSchedule({ items, now, live, showStart, lineup, planning, labelledBy }: {
  items: readonly ScheduleItem[]
  now: Date
  /** Whether the day's companion is open: On now and Next only mean something on the day. */
  live: boolean
  /** The day's start: the clock line is drawn from then until the day's last set ends, never before (V2.1.3). */
  showStart: string
  /** The day's lineup, for each set's artwork. */
  lineup?: readonly ShowArtist[]
  planning: SchedulePlanning
  labelledBy: string
}) {
  const [view, setView] = useState<View>('grid')
  const [filter, setFilter] = useState<Filter>('all')
  const mine = planning.mine
  const planned = sortSchedule(items.filter((item) => item.kind === 'set' && mine.has(item.id)))
  const overlaps = overlapsOf(planned)
  const stages = stagesOf(items)
  const labelOf = new Map(items.map((item) => [item.id, item.label]))
  const { current, next } = live ? nowAndNext([...items], now) : { current: [], next: [] }
  const currentIds = new Set(current.map((item) => item.id))
  const nextIds = new Set(next.map((item) => item.id))

  const shown = filter === 'all' ? items
    : filter === 'mine' ? items.filter((item) => item.kind === 'set' && mine.has(item.id))
      : items.filter((item) => item.stage === filter.slice('stage:'.length))
  const lanes: Array<string | null> = stages.length ? stages : [null]
  const visibleLanes = filter.startsWith('stage:') ? lanes.filter((lane) => lane === filter.slice('stage:'.length)) : lanes
  // A wide screen keeps time running left to right with a row per stage; a phone turns it, time down the page and a column per stage.
  const wide = useMediaQuery('(min-width: 1024px)')
  const [gridWidth, setGridWidth] = useState(0)
  const watchGrid = useCallback((node: HTMLDivElement | null) => {
    if (!node) return
    setGridWidth(node.clientWidth)
    const observer = new ResizeObserver(() => setGridWidth(node.clientWidth))
    observer.observe(node)
    return () => observer.disconnect()
  }, [])
  // On a wide screen the time axis stretches to the width it is given (a normal day fills the page), within limits; a very long
  // day keeps its minimum scale and scrolls sideways instead of squeezing the sets.
  const natural = wide ? layoutGrid(shown, visibleLanes) : null
  const minutes = natural ? natural.width / PX_PER_MINUTE : 0
  const fitted = minutes > 0 && gridWidth > 0 ? Math.min(FIT_MAX, Math.max(FIT_MIN, (gridWidth - GRID_CHROME) / minutes)) : PX_PER_MINUTE
  const grid = natural ? layoutGrid(shown, visibleLanes, fitted) : null
  const tall = wide ? null : layoutTallGrid(shown, visibleLanes)
  const clashNames = [...overlaps.entries()].flatMap(([id, others]) => others.map((other) => [id, other] as const))
    .filter(([a, b]) => a < b)
    .map(([a, b]) => `${labelOf.get(a)} and ${labelOf.get(b)}`)
  const clockOn = live && showsTimelineNow(items, showStart, now)
  const nowX = clockOn && grid ? grid.at(now.getTime()) : null
  const nowY = clockOn && tall ? tall.at(now.getTime()) : null

  return (
    <div className="companion-festival">
      <div className="companion-festival-tools">
        <SegmentedControl<View> label="Timetable view" value={view} onValueChange={setView}
          options={[{ value: 'grid', label: 'Grid' }, { value: 'day', label: <>My day<span className="companion-count">{planned.length}</span></> }]} />
        {view === 'grid' && (
          <ChipGroup label="Show sets" scroll>
            <FilterChip selected={filter === 'all'} onClick={() => setFilter('all')}>All stages</FilterChip>
            {stages.map((stage) => <FilterChip key={stage} selected={filter === `stage:${stage}`} onClick={() => setFilter(`stage:${stage}`)}>{stage}</FilterChip>)}
            <FilterChip selected={filter === 'mine'} count={planned.length} onClick={() => setFilter('mine')}>My plan</FilterChip>
          </ChipGroup>
        )}
      </div>

      {view === 'grid' ? (
        shown.filter((item) => item.kind !== 'doors').length === 0 ? (
          <p className="text-sm text-muted-foreground">
            {filter === 'mine' ? 'Nothing planned for this day yet. Choose the sets you want to see.' : 'Nothing on this stage.'}
          </p>
        ) : (
          wide && grid ? (
            <div ref={watchGrid} className="companion-grid-scroll" role="region" aria-label="Stage grid, scrolls sideways" tabIndex={0}>
              <div className="companion-grid" style={{ ['--grid-width' as string]: `${grid.width}px` }}>
                <div className="companion-grid-axis">
                  <span className="companion-grid-corner" />
                  <div className="companion-grid-hours" aria-hidden="true">
                    {grid.hours.map((hour) => (
                      <span key={hour} style={{ left: grid.at(hour) ?? 0 }}>{clockOf(new Date(hour).toISOString()).replace(':00', '')}</span>
                    ))}
                    {nowX !== null && <span className="companion-grid-now-tag" style={{ left: nowX }}>{clockOf(now.toISOString())}</span>}
                  </div>
                </div>
                {grid.lanes.map((lane) => (
                  <div key={lane.stage ?? NO_STAGE} className="companion-lane" role="group" aria-label={lane.stage ?? NO_STAGE}>
                    <div className="companion-lane-label">
                      <b>{lane.stage ?? NO_STAGE}</b>
                      <span>{lane.cells.length} {lane.cells.length === 1 ? 'set' : 'sets'}</span>
                    </div>
                    <ol className="companion-lane-track" style={{ ['--rows' as string]: lane.rows }}>
                      {lane.cells.map((cell) => (
                        <li key={cell.item.id} style={{ left: cell.left, width: cell.width, top: `calc(${cell.row} * var(--row-height) + 6px)` }} className="companion-cell">
                          <Tile cell={cell} lineup={lineup} isNow={currentIds.has(cell.item.id)} isNext={nextIds.has(cell.item.id)} planning={planning}
                            clash={overlaps.get(cell.item.id)?.map((id) => labelOf.get(id)).filter(Boolean).join(', ') ?? null} />
                        </li>
                      ))}
                    </ol>
                  </div>
                ))}
                {nowX !== null && <div className="companion-grid-now" style={{ left: `calc(var(--lane-label) + ${nowX}px)` }} aria-hidden="true" />}
              </div>
            </div>
          ) : tall ? (
            <div className="companion-grid-scroll" role="region" aria-label="Stage grid, scrolls sideways" tabIndex={0}>
              <div className="companion-tall-grid" style={{ gridTemplateColumns: `var(--hours-col) ${tall.lanes.map((lane) => `minmax(${lane.columns * 128}px, ${lane.columns}fr)`).join(' ')}` }}>
                <span className="companion-tall-grid-corner" />
                {tall.lanes.map((lane) => (
                  <div key={`head-${lane.stage ?? NO_STAGE}`} className="companion-tall-lane-label" aria-hidden="true">
                    <b>{lane.stage ?? NO_STAGE}</b>
                    <span>{lane.cells.length} {lane.cells.length === 1 ? 'set' : 'sets'}</span>
                  </div>
                ))}
                <div className="companion-tall-grid-hours" aria-hidden="true" style={{ height: tall.height }}>
                  {/* An hour label that would sit under the now tag is left out: the tag says the time. */}
                  {tall.hours.filter((hour) => nowY === null || Math.abs((tall.at(hour) ?? 0) - nowY) >= 24).map((hour) => (
                    <span key={hour} style={{ top: tall.at(hour) ?? 0 }}>{clockOf(new Date(hour).toISOString()).replace(':00', '')}</span>
                  ))}
                  {nowY !== null && <span className="companion-tall-grid-now-tag" style={{ top: nowY }}>{clockOf(now.toISOString())}</span>}
                </div>
                {tall.lanes.map((lane) => (
                  <ol key={lane.stage ?? NO_STAGE} className="companion-tall-lane-track" aria-label={lane.stage ?? NO_STAGE} style={{ height: tall.height }}>
                    {lane.cells.map((cell) => (
                      <li key={cell.item.id} style={{ top: cell.top, height: cell.height, left: `${(cell.column / lane.columns) * 100}%`, width: `${100 / lane.columns}%` }} className="companion-tall-cell">
                        <Tile cell={cell} lineup={lineup} isNow={currentIds.has(cell.item.id)} isNext={nextIds.has(cell.item.id)} planning={planning}
                          clash={overlaps.get(cell.item.id)?.map((id) => labelOf.get(id)).filter(Boolean).join(', ') ?? null} />
                      </li>
                    ))}
                  </ol>
                ))}
                {nowY !== null && <div className="companion-tall-grid-now" style={{ top: `calc(var(--head) + ${nowY}px)` }} aria-hidden="true" />}
              </div>
            </div>
          ) : null
        )
      ) : (
        <MyDay planned={planned} lineup={lineup} overlaps={overlaps} labelOf={labelOf} planning={planning} currentIds={currentIds} nextIds={nextIds} onOpenGrid={() => setView('grid')} labelledBy={labelledBy} />
      )}

      {view === 'grid' && clashNames.length > 0 && (
        <p className="companion-clash" role="status">
          <TriangleAlert aria-hidden="true" className="size-4 shrink-0 text-warning" />
          <span>Your plan overlaps: {clashNames.join('; ')}. It is allowed, but you can’t see both.</span>
        </p>
      )}
      <p className="text-xs text-muted-foreground">Plans show who intends to see a set. They are not attendance; your RSVP for the day is.</p>
    </div>
  )
}

function Tile({ cell, lineup, isNow, isNext, planning, clash }: { cell: { item: ScheduleItem }; lineup?: readonly ShowArtist[]; isNow: boolean; isNext: boolean; planning: SchedulePlanning; clash: string | null }) {
  const { item } = cell
  const from = clockOf(item.starts_at)
  const until = item.ends_at ? clockOf(item.ends_at) : null
  // "1:00–1:45 PM" when both share the same AM/PM: short enough to stay on one line in a narrow set.
  const range = until === null ? from : from.slice(-2) === until.slice(-2) ? `${from.slice(0, -3)}–${until}` : `${from}–${until}`
  const planners = planning.planners[item.id] ?? []
  const others = planners.filter((member) => member.userId !== planning.viewerId)
  const text = plannerText(planners, planning.viewerId)
  const body = (
    <>
      <span className="companion-tile-head">
        {item.kind === 'set' && <ArtistArt artwork={artworkOf(item, lineup)} size={22} />}
        <span className="companion-tile-name">{item.label}</span>
      </span>
      <span className="companion-tile-time">{range}</span>
      <span className="companion-tile-foot">
        <span className="companion-tile-people" aria-hidden="true">
          {others.slice(0, 3).map((member) => <Avatar key={member.userId} name={member.displayName} url={member.avatarUrl} size={20} />)}
          {others.length > 3 && <span className="companion-tile-more">+{others.length - 3}</span>}
        </span>
        {isNow && <Badge variant="success">Now</Badge>}
        {isNext && <Badge variant="outline">Next</Badge>}
      </span>
    </>
  )
  if (item.kind !== 'set') {
    return <div className="companion-tile" data-kind="other" data-state={isNow ? 'now' : isNext ? 'next' : undefined}>{body}</div>
  }
  const isMine = planning.mine.has(item.id)
  if (planning.readOnly) {
    // Offline: the same tile, as information. The plan is shown by the mark and in words, never changed from here.
    return (
      <div className="companion-tile" data-readonly="" data-planned={isMine ? '' : undefined}
        data-state={isNow ? 'now' : isNext ? 'next' : undefined} data-clash={clash ? '' : undefined}>
        {body}
        {(isMine || clash) && <span className="companion-tile-mark" aria-hidden="true">{clash ? <TriangleAlert /> : <Check />}</span>}
        {isMine && <span className="sr-only">In your plan.</span>}
        {text && <span className="sr-only">Planning to see it: {text}.</span>}
        {clash && <span className="sr-only">Overlaps {clash}.</span>}
      </div>
    )
  }
  return (
    <button type="button" className="companion-tile" aria-pressed={isMine} disabled={planning.busy.has(item.id)}
      data-state={isNow ? 'now' : isNext ? 'next' : undefined} data-clash={clash ? '' : undefined}
      onClick={() => planning.onToggle(item, !isMine)}>
      {/* One fixed name ("Plan <set>") whose state is aria-pressed: the label never contradicts the state. */}
      <span className="sr-only">Plan </span>
      {body}
      <span className="companion-tile-mark" aria-hidden="true">{clash ? <TriangleAlert /> : isMine ? <Check /> : <Plus />}</span>
      {text && <span className="sr-only">Planning to see it: {text}.</span>}
      {clash && <span className="sr-only">Overlaps {clash}.</span>}
    </button>
  )
}

function MyDay({ planned, lineup, overlaps, labelOf, planning, currentIds, nextIds, onOpenGrid, labelledBy }: {
  planned: ScheduleItem[]
  lineup?: readonly ShowArtist[]
  overlaps: Map<string, string[]>
  labelOf: Map<string, string>
  planning: SchedulePlanning
  currentIds: Set<string>
  nextIds: Set<string>
  onOpenGrid: () => void
  labelledBy: string
}) {
  if (planned.length === 0) {
    return (
      <div className="companion-empty">
        <p className="text-sm text-muted-foreground">
          {planning.readOnly ? 'Nothing planned for this day was saved on this device.' : 'Nothing planned for this day yet. Choose the sets you want to see on the grid and they appear here in order.'}
        </p>
        <Button type="button" variant="outline" size="sm" onClick={onOpenGrid}>Open the grid</Button>
      </div>
    )
  }
  const changes = stageChanges(planned)
  const between = new Map(changes.map((change) => [change.to.id, change]))
  return (
    <ol className="companion-itinerary" aria-labelledby={labelledBy}>
      {planned.map((item) => {
        const change = between.get(item.id)
        const clash = overlaps.get(item.id)
        return (
          <li key={item.id} className="companion-itinerary-row" data-state={currentIds.has(item.id) ? 'now' : nextIds.has(item.id) ? 'next' : undefined}>
            {change && (
              <p className="companion-itinerary-move">
                <ArrowRightLeft aria-hidden="true" className="size-4 shrink-0" />
                <span>
                  {change.from.stage} to {change.to.stage}
                  {change.minutes === null ? '' : change.minutes < 0 ? `, overlaps by ${-change.minutes} min` : `, ${change.minutes} min after ${change.from.label} ends`}
                </span>
              </p>
            )}
            <div className="companion-itinerary-set">
              <span className="companion-slot-time"><span>{clockOf(item.starts_at)}</span>{item.ends_at && <span className="companion-slot-until">to {clockOf(item.ends_at)}</span>}</span>
              <div className="companion-itinerary-body">
                <ArtistArt artwork={artworkOf(item, lineup)} size={32} />
                <div className="companion-slot-text">
                <p className="companion-slot-name"><span>{item.label}</span>
                  {currentIds.has(item.id) && <Badge variant="success">On now</Badge>}
                  {nextIds.has(item.id) && <Badge variant="outline">Next</Badge>}
                </p>
                {item.stage && <p className="companion-slot-meta">{item.stage}</p>}
                {clash && (
                  <p className="companion-slot-warning">
                    <TriangleAlert aria-hidden="true" className="size-4 shrink-0 text-warning" />
                    <span>Overlaps {clash.map((id) => labelOf.get(id)).filter(Boolean).join(', ')}</span>
                  </p>
                )}
                </div>
              </div>
              {!planning.readOnly && (
                <Button type="button" variant="ghost" size="sm" disabled={planning.busy.has(item.id)} onClick={() => planning.onToggle(item, false)}>
                  Remove<span className="sr-only"> {item.label} from my plan</span>
                </Button>
              )}
            </div>
          </li>
        )
      })}
    </ol>
  )
}
