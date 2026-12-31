'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { ArrowRightLeft, Check, Plus, TriangleAlert, UnfoldHorizontal } from 'lucide-react'
import { Avatar } from '@/components/ui/avatar'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { ChipGroup, FilterChip } from '@/components/ui/chip'
import { SegmentedControl } from '@/components/ui/segmented-control'
import { ArtistArt } from '@/components/companion/ArtistArt'
import { idleTimes, layoutGrid, layoutTallGrid, PX_PER_MINUTE, stageFits, type GridGap } from '@/lib/companion/grid'
import { useMediaQuery } from '@/lib/hooks/browser-state'
import { artworkOf, showsTimelineNow } from '@/lib/companion/live'
import { plannerText, type SchedulePlanning } from '@/lib/companion/planning'
import { clockOf, lengthText, nowAndNext, overlapsOf, performanceEnd, sortSchedule, stageChanges, stagesOf, type ScheduleItem } from '@/lib/companion/schedule'
import { useRemembered } from '@/lib/page-memory'
import { stageVariables, type FittedStageColors } from '@/lib/companion/stage-colors'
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
const FIT_NEEDED_MAX = 6
// The phone grid scrolls sideways, so a stage column is as wide as its own content needs and nothing is ever cut: the widest word, the
// longest name over two lines (with the thumbnail) and a time range such as "11:30 PM–1:00 AM". Measured in characters, not pixels, so
// it holds for any theme and any name; a name that still needs a third line wraps, it is never clipped.
const NAME_CHAR = 7.6
const TIME_CHARS = 17
/** The width one tile needs for this name (with its thumbnail) and a time range, in pixels. */
function tileNeed(label: string): number {
  const word = Math.max(6, ...label.split(/\s+/).map((part) => part.length))
  const text = Math.max(word * NAME_CHAR + 28, Math.ceil(Math.max(6, label.length) / 2) * NAME_CHAR * 1.45 + 28, TIME_CHARS * 6.6)
  return Math.min(260, Math.ceil(text + 24))
}
/** How many lines the name takes in a tile of that width. A tile is often wider than that, never narrower. */
const nameLines = (label: string, width: number) => Math.ceil((label.length * NAME_CHAR) / Math.max(1, width - 24 - 28))
function columnMinWidth(labels: readonly string[], columns: number): number {
  return Math.max(...labels.map(tileNeed), tileNeed('')) * columns
}

export function FestivalSchedule({ items, now, live, showStart, zone, lineup, planning, labelledBy, stageColors }: {
  items: readonly ScheduleItem[]
  now: Date
  /** Whether the day's companion is open: On now and Next only mean something on the day. */
  live: boolean
  /** The day's start: the clock line is drawn from then until the day's last set ends, never before (V2.1.3). */
  showStart: string
  /** The venue's time zone, null when it has none. */
  zone: string | null | undefined
  /** The day's lineup, for each set's artwork. */
  lineup?: readonly ShowArtist[]
  planning: SchedulePlanning
  labelledBy: string
  /** The festival's stage colours fitted to the member's theme (FT-0174 extension): a stage with none keeps the page's own look. */
  stageColors?: FittedStageColors
}) {
  const [view, setView] = useRemembered<View>('timetable:view', 'grid')
  const stageStyle = (stage: string | null | undefined) => stageVariables(stageColors, stage) as React.CSSProperties | undefined
  const coloured = (stage: string | null | undefined) => (stageStyle(stage) ? '' : undefined)
  const [filter, setFilter] = useRemembered<Filter>(`timetable:filter:${showStart}`, 'all')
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
  //
  // An hour or more in which nothing is on anywhere is drawn short (V2.3.2), and the member can have every hour drawn in full.
  const [full, setFull] = useRemembered('timetable:full', false)
  const idle = idleTimes(items)
  const breaks = full ? [] : idle
  const hasBreaks = idle.length > 0 && (wide ? layoutGrid(shown, visibleLanes, PX_PER_MINUTE, idle) : layoutTallGrid(shown, visibleLanes, undefined, idle)).gaps.length > 0
  const natural = wide ? layoutGrid(shown, visibleLanes, PX_PER_MINUTE, breaks) : null
  const minutes = natural ? (natural.width - natural.gapPixels) / PX_PER_MINUTE : 0
  const fitToPage = minutes > 0 && gridWidth > 0 ? Math.min(FIT_MAX, Math.max(FIT_MIN, (gridWidth - GRID_CHROME - natural!.gapPixels) / minutes)) : PX_PER_MINUTE
  // ...but never narrower than a name needs: the scale rises until every set of 40 minutes or more is wide enough for its own name and
  // time, and a day wider than the screen scrolls sideways. (A shorter set is drawn at the minimum width instead.)
  const needed = natural ? Math.max(0, ...natural.lanes.flatMap((lane) => lane.cells).map((cell) => {
    const start = Date.parse(cell.item.starts_at)
    const minutesLong = (performanceEnd(shown, cell.item) - start) / 60_000
    return minutesLong >= 40 ? tileNeed(cell.item.label) / minutesLong : 0
  })) : 0
  const fitted = Math.min(FIT_NEEDED_MAX, Math.max(fitToPage, needed))
  const grid = natural ? layoutGrid(shown, visibleLanes, fitted, breaks) : null
  const tall = wide ? null : layoutTallGrid(shown, visibleLanes, undefined, breaks)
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
        {view === 'grid' && hasBreaks && (
          <Button type="button" variant="ghost" size="sm" className="companion-grid-breaks" aria-pressed={full} onClick={() => setFull(!full)}>
            <UnfoldHorizontal aria-hidden="true" />Full timeline
          </Button>
        )}
        {view === 'grid' && (
          <ChipGroup label="Show sets" scroll>
            <FilterChip selected={filter === 'all'} onClick={() => setFilter('all')}>All stages</FilterChip>
            {stages.map((stage) => (
              <FilterChip key={stage} selected={filter === `stage:${stage}`} onClick={() => setFilter(`stage:${stage}`)} style={stageStyle(stage)} data-stage-colour={coloured(stage)}>
                {stageStyle(stage) && <span className="companion-stage-dot" aria-hidden="true" />}{stage}
              </FilterChip>
            ))}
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
                <div className="companion-grid-lines" aria-hidden="true">{grid.hours.map((hour) => <i key={hour} style={{ left: grid.at(hour) ?? 0 }} />)}</div>
                {grid.gaps.map((gap) => <Break key={gap.from} gap={gap} zone={zone} style={{ left: `calc(var(--lane-label) + ${gap.at}px)`, width: gap.size }} />)}
                <div className="companion-grid-axis">
                  <span className="companion-grid-corner" />
                  <div className="companion-grid-hours" aria-hidden="true">
                    {grid.hours.map((hour) => (
                      <span key={hour} style={{ left: grid.at(hour) ?? 0 }}>{clockOf(new Date(hour).toISOString(), zone).replace(':00', '')}</span>
                    ))}
                    {nowX !== null && <span className="companion-grid-now-tag" style={{ left: nowX }}>{clockOf(now.toISOString(), zone)}</span>}
                  </div>
                </div>
                {grid.lanes.map((lane) => (
                  <div key={lane.stage ?? NO_STAGE} className="companion-lane" role="group" aria-label={lane.stage ?? NO_STAGE} style={stageStyle(lane.stage)} data-stage-colour={coloured(lane.stage)}>
                    <div className="companion-lane-label">
                      <b>{lane.stage ?? NO_STAGE}</b>
                      <span>{lane.cells.length} {lane.cells.length === 1 ? 'set' : 'sets'}</span>
                    </div>
                    <ol className="companion-lane-track" style={{ ['--rows' as string]: lane.rows }}>
                      {lane.cells.map((cell) => (
                        <li key={cell.item.id} style={{ left: cell.left, width: cell.width, top: `calc(${cell.row} * var(--row-height) + 6px)` }} className="companion-cell" data-short={cell.short ? '' : undefined}>
                          <Tile zone={zone} cell={cell} lineup={lineup} isNow={currentIds.has(cell.item.id)} isNext={nextIds.has(cell.item.id)} planning={planning} short={cell.short}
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
            <div className="companion-grid-scroll companion-tall-scroll" role="region" aria-label="Stage grid, scrolls sideways" tabIndex={0}>
              <div className="companion-tall-grid" data-stages={tall.lanes.length} style={{ gridTemplateColumns: `var(--hours-col) ${tall.lanes.map((lane) => `minmax(${columnMinWidth(lane.cells.map((cell) => cell.item.label), lane.columns)}px, ${lane.columns}fr)`).join(' ')}` }}>
                <span className="companion-tall-grid-corner" />
                {tall.lanes.map((lane) => (
                  <div key={`head-${lane.stage ?? NO_STAGE}`} className="companion-tall-lane-label" aria-hidden="true" style={stageStyle(lane.stage)} data-stage-colour={coloured(lane.stage)}>
                    <b>{lane.stage ?? NO_STAGE}</b>
                    <span>{lane.cells.length} {lane.cells.length === 1 ? 'set' : 'sets'}</span>
                  </div>
                ))}
                <div className="companion-tall-grid-hours" aria-hidden="true" style={{ height: tall.height }}>
                  {/* An hour label that would sit under the now tag is left out: the tag says the time. */}
                  {tall.hours.filter((hour) => nowY === null || Math.abs((tall.at(hour) ?? 0) - nowY) >= 24).map((hour) => (
                    <span key={hour} style={{ top: tall.at(hour) ?? 0 }}>{clockOf(new Date(hour).toISOString(), zone).replace(':00', '')}</span>
                  ))}
                  {nowY !== null && <span className="companion-tall-grid-now-tag" style={{ top: nowY }}>{clockOf(now.toISOString(), zone).replace(/ [AP]M$/, '')}</span>}
                </div>
                <div className="companion-tall-grid-lines" aria-hidden="true">{tall.hours.map((hour) => <i key={hour} style={{ top: tall.at(hour) ?? 0 }} />)}</div>
                {tall.gaps.map((gap) => <Break key={gap.from} gap={gap} zone={zone} style={{ top: gap.at, height: gap.size }} />)}
                {tall.lanes.map((lane) => { const tileWidth = columnMinWidth(lane.cells.map((cell) => cell.item.label), 1); return (
                  <ol key={lane.stage ?? NO_STAGE} className="companion-tall-lane-track" aria-label={lane.stage ?? NO_STAGE} style={{ height: tall.height, ...stageStyle(lane.stage) }} data-stage-colour={coloured(lane.stage)}>
                    {lane.cells.map((cell) => (
                      <li key={cell.item.id} style={{ top: cell.top, height: cell.height, left: `${(cell.column / lane.columns) * 100}%`, width: `${100 / lane.columns}%` }} className="companion-tall-cell" data-short={cell.short ? '' : undefined}>
                        <Tile zone={zone} cell={cell} lineup={lineup} isNow={currentIds.has(cell.item.id)} isNext={nextIds.has(cell.item.id)} planning={planning} short={cell.short}
                          stage={tall.lanes.length < 2 ? undefined : stageFits(cell.height, nameLines(cell.item.label, tileWidth), !cell.short) ? 'shown' : 'spoken'}
                          clash={overlaps.get(cell.item.id)?.map((id) => labelOf.get(id)).filter(Boolean).join(', ') ?? null} />
                      </li>
                    ))}
                  </ol>
                ) })}
                {nowY !== null && <div className="companion-tall-grid-now" style={{ top: nowY }} aria-hidden="true" />}
              </div>
            </div>
          ) : null
        )
      ) : (
        <MyDay planned={planned} zone={zone} lineup={lineup} overlaps={overlaps} labelOf={labelOf} planning={planning} currentIds={currentIds} nextIds={nextIds} onOpenGrid={() => setView('grid')} labelledBy={labelledBy} stageStyle={stageStyle} />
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

/** A long empty stretch drawn short: how long it really is, in words. */
function Break({ gap, zone, style }: { gap: GridGap; zone: string | null | undefined; style: React.CSSProperties }) {
  return (
    <p className="companion-grid-gap" style={style}>
      <span>Nothing on <b>{lengthText(Math.round((gap.to - gap.from) / 60_000))}</b>
        <span className="sr-only">, from {clockOf(new Date(gap.from).toISOString(), zone)} to {clockOf(new Date(gap.to).toISOString(), zone)}</span>
      </span>
    </p>
  )
}

function Tile({ cell, zone, lineup, isNow, isNext, planning, clash, stage, short = false }: {
  cell: { item: ScheduleItem }
  zone: string | null | undefined
  lineup?: readonly ShowArtist[]
  isNow: boolean
  isNext: boolean
  planning: SchedulePlanning
  clash: string | null
  /** On a phone the stage names scroll away with the page, so with several stages each set names its own; one too short only says it. */
  stage?: 'shown' | 'spoken'
  /** Squeezed short set: uses compact artwork and layout so name and time fit cleanly. */
  short?: boolean
}) {
  const { item } = cell
  const from = clockOf(item.starts_at, zone)
  const until = item.ends_at ? clockOf(item.ends_at, zone) : null
  // "1:00–1:45 PM" when both share the same AM/PM: short enough to stay on one line in a narrow set.
  const range = until === null ? from : from.slice(-2) === until.slice(-2) ? `${from.slice(0, -3)}–${until}` : `${from}–${until}`
  const planners = planning.planners[item.id] ?? []
  const others = planners.filter((member) => member.userId !== planning.viewerId)
  const text = plannerText(planners, planning.viewerId)
  const body = (
    <>
      <span className="companion-tile-head">
        {item.kind === 'set' && <ArtistArt artwork={artworkOf(item, lineup)} size={short ? 18 : 22} />}
        <span className="companion-tile-name">{item.label}</span>
      </span>
      <span className="companion-tile-time">{range}</span>
      {stage && item.stage && <span className={stage === 'shown' ? 'companion-tile-stage' : 'sr-only'}>{item.stage}</span>}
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
    <button type="button" className="companion-tile" aria-pressed={isMine} aria-disabled={planning.busy.has(item.id) || undefined}
      data-state={isNow ? 'now' : isNext ? 'next' : undefined} data-clash={clash ? '' : undefined}
      onClick={() => { if (!planning.busy.has(item.id)) planning.onToggle(item, !isMine) }}>
      {/* One fixed name ("Plan <set>") whose state is aria-pressed: the label never contradicts the state. */}
      <span className="sr-only">Plan </span>
      {body}
      <span className="companion-tile-mark" aria-hidden="true">{clash ? <TriangleAlert /> : isMine ? <Check /> : <Plus />}</span>
      {text && <span className="sr-only">Planning to see it: {text}.</span>}
      {clash && <span className="sr-only">Overlaps {clash}.</span>}
    </button>
  )
}

function MyDay({ planned, zone, lineup, overlaps, labelOf, planning, currentIds, nextIds, onOpenGrid, labelledBy, stageStyle }: {
  planned: ScheduleItem[]
  zone: string | null | undefined
  lineup?: readonly ShowArtist[]
  overlaps: Map<string, string[]>
  labelOf: Map<string, string>
  planning: SchedulePlanning
  currentIds: Set<string>
  nextIds: Set<string>
  onOpenGrid: () => void
  labelledBy: string
  stageStyle: (stage: string | null | undefined) => React.CSSProperties | undefined
}) {
  // A removed set leaves with its button: the keyboard moves to the next one, or to the way back to the grid.
  const area = useRef<HTMLDivElement>(null)
  const focusNext = useRef<string | null>(null)
  useEffect(() => {
    if (focusNext.current === null) return
    const target = area.current?.querySelector<HTMLElement>(focusNext.current ? `[data-remove="${focusNext.current}"]` : '.companion-empty button')
    focusNext.current = null
    target?.focus({ preventScroll: true })
  }, [planned.length])
  const removeSet = (item: ScheduleItem) => {
    if (planning.busy.has(item.id)) return
    const index = planned.indexOf(item)
    focusNext.current = (planned[index + 1] ?? planned[index - 1])?.id ?? ''
    planning.onToggle(item, false)
  }
  if (planned.length === 0) {
    return (
      <div ref={area}>
        <div className="companion-empty">
        <p className="text-sm text-muted-foreground">
          {planning.readOnly ? 'Nothing planned for this day was saved on this device.' : 'Nothing planned for this day yet. Choose the sets you want to see on the grid and they appear here in order.'}
        </p>
        <Button type="button" variant="outline" size="sm" onClick={onOpenGrid}>Open the grid</Button>
      </div></div>
    )
  }
  const changes = stageChanges(planned)
  const between = new Map(changes.map((change) => [change.to.id, change]))
  return (
    <div ref={area}><ol className="companion-itinerary" aria-labelledby={labelledBy}>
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
                  {change.minutes === null ? '' : change.minutes < 0 ? `, overlaps by ${lengthText(-change.minutes)}` : change.minutes === 0 ? `, right after ${change.from.label}` : `, ${lengthText(change.minutes)} after ${change.from.label} ends`}
                </span>
              </p>
            )}
            <div className="companion-itinerary-set" style={stageStyle(item.stage)} data-stage-colour={stageStyle(item.stage) ? '' : undefined}>
              <span className="companion-slot-time"><span>{clockOf(item.starts_at, zone)}</span>{item.ends_at && <span className="companion-slot-until">to {clockOf(item.ends_at, zone)}</span>}</span>
              <div className="companion-itinerary-body">
                <ArtistArt artwork={artworkOf(item, lineup)} size={32} />
                <div className="companion-slot-text">
                <p className="companion-slot-name"><span>{item.label}</span>
                  {currentIds.has(item.id) && <Badge variant="success">On now</Badge>}
                  {nextIds.has(item.id) && <Badge variant="outline">Next</Badge>}
                </p>
                {item.stage && <p className="companion-slot-meta"><span className={stageStyle(item.stage) ? 'companion-stage-tag' : undefined}>{item.stage}</span></p>}
                {clash && (
                  <p className="companion-slot-warning">
                    <TriangleAlert aria-hidden="true" className="size-4 shrink-0 text-warning" />
                    <span>Overlaps {clash.map((id) => labelOf.get(id)).filter(Boolean).join(', ')}</span>
                  </p>
                )}
                </div>
              </div>
              {!planning.readOnly && (
                <Button type="button" variant="ghost" size="sm" data-remove={item.id} aria-disabled={planning.busy.has(item.id) || undefined} onClick={() => removeSet(item)}>
                  Remove<span className="sr-only"> {item.label} from my plan</span>
                </Button>
              )}
            </div>
          </li>
        )
      })}
    </ol></div>
  )
}
