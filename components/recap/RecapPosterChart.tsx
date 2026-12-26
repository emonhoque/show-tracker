'use client'

// The member's shows by month (a year) or by year (All time), made of their posters: one poster is one attended show,
// every poster in a chart has the same size, so a stack's height is its count, and the count is printed above it. A
// highlight dims every poster it is not about. Choosing a month lists its shows; choosing a year opens it.
import { useState, type CSSProperties, type ReactNode } from 'react'
import { formatInTimeZone } from 'date-fns-tz'
import { showDay, showMonth, showYear, zoneOfShow } from '@/lib/show-calendar'
import { MONTH_NAMES, type AttendedShow, type LifetimeRecap, type RecapData } from '@/lib/recap-stats'
import { describeEqualMonthRun } from '@/components/recap/stories'
import { Button } from '@/components/ui/button'
import { listNames, monthName, plural, ShowLink } from './RecapParts'
import { RecapPoster } from './RecapPoster'

type Lit = ReadonlySet<string> | null

interface Stack {
  key: string
  name: string
  /** The label on a wide and on a narrow screen. */
  label: string
  short: string
  shows: readonly AttendedShow[]
  /** A month the year has not reached. */
  future?: boolean
}

/** With this many stacks on the highest count, none of them stands out. */
const PEAKS_AT_MOST = 3
/** The content's width (px) from which each number of posters side by side applies: phone, tablet, desktop (recap.css). */
const WIDTHS = [310, 650, 1100] as const
/** Above this many years a phone shows one row per year. */
const YEARS_ACROSS_PHONE = 9
const POSTER_MIN = 14
/** The widest the content can be in each of the three, for the most a poster can measure (it never passes 86 px). */
const WIDEST = [720, 1024, 1400] as const
/** Under this a poster is only ever a thumbnail (RecapPoster). */
const THUMB_MAX = 80

/** "Jul 9": hundreds of these stand on the chart. */
const shortDay = (show: AttendedShow) => { const [, month, day] = showDay(show.dateTime, show.zone).split('-'); return `${MONTH_NAMES[Number(month) - 1].slice(0, 3)} ${Number(day)}` }

/** The shows under each key, in their order: one pass, however many stacks there are. */
function stacked(shows: readonly AttendedShow[], keyOf: (iso: string, zone: string | undefined) => number): Map<number, AttendedShow[]> {
  const stacks = new Map<number, AttendedShow[]>()
  for (const show of shows) {
    const key = keyOf(show.dateTime, show.zone)
    const stack = stacks.get(key)
    if (stack) stack.push(show)
    else stacks.set(key, [show])
  }
  return stacks
}

export function peaksOf(counts: readonly number[]): number[] {
  const max = Math.max(...counts)
  const peaks = counts.flatMap((count, index) => (count === max ? [index] : []))
  return max > 1 && peaks.length <= PEAKS_AT_MOST ? peaks : []
}

/** Posters side by side in a stack, [phone, tablet, desktop]: enough to keep the fullest one low, never too small to see. */
export function postersAcross(kind: 'month' | 'year', stacks: number, max: number): [number, number, number] {
  if (kind === 'month') {
    const wide = max > 9 ? 3 : max > 3 ? 2 : 1
    return [max > 9 ? 2 : 1, Math.min(wide, max > 12 ? 3 : 2), wide]
  }
  const fit = (width: number, wanted: number) => Math.max(1, Math.min(wanted, Math.floor((width / stacks - 12) / POSTER_MIN)))
  const wide = max > 40 ? 8 : 4
  return [stacks > YEARS_ACROSS_PHONE ? 12 : max > 90 ? 5 : 4, fit(WIDTHS[1], wide), fit(WIDTHS[2], wide)]
}

function PosterStacks({ kind, stacks, lit, open, controls, onPick, label }: {
  kind: 'month' | 'year'
  stacks: readonly Stack[]
  lit: Lit
  open?: string | null
  controls?: string
  onPick: (key: string) => void
  label: string
}) {
  const counts = stacks.map((stack) => stack.shows.length)
  const peaks = peaksOf(counts)
  const across = postersAcross(kind, stacks.length, Math.max(...counts))
  const widths = WIDTHS.map((width, i) => Math.min(86, Math.max(16, Math.floor((width / stacks.length - 8) / across[i]))))
  const sizes = kind === 'year' && stacks.length > YEARS_ACROSS_PHONE
    ? `(max-width: 719px) 20px, (max-width: 1023px) ${widths[1]}px, ${widths[2]}px`
    : `(max-width: 719px) ${widths[0]}px, (max-width: 1023px) ${widths[1]}px, ${widths[2]}px`
  const widest = Math.max(...WIDEST.map((width, i) => (i === 0 && kind === 'year' && stacks.length > YEARS_ACROSS_PHONE ? width : width / stacks.length) / across[i]))
  const frame = widest < THUMB_MAX ? { size: Math.max(...widths.slice(1), kind === 'year' && stacks.length > YEARS_ACROSS_PHONE ? 20 : widths[0]) } : { sizes }
  return (
    <ol className="recap-stacks" data-kind={kind} data-rows={kind === 'year' && stacks.length > YEARS_ACROSS_PHONE ? '' : undefined} aria-label={label}
      style={{ '--stacks': stacks.length, '--across': across[0], '--across-md': across[1], '--across-lg': across[2] } as CSSProperties}>
      {stacks.map((stack, index) => {
        const count = stack.shows.length
        const state = stack.future ? 'future' : count === 0 ? 'zero' : peaks.includes(index) ? 'peak' : 'value'
        const litHere = lit ? stack.shows.filter((show) => lit.has(show.id)).length : 0
        const picture = (
          <>
            <span className="recap-stack-count">{stack.future ? '' : count}</span>
            <span className="recap-stack-posters">
              {stack.shows.map((show) => (
                <span key={show.id} className="recap-stack-poster" data-dim={lit && !lit.has(show.id) ? '' : undefined}
                  title={`${show.title}, ${shortDay(show)}`}>
                  <RecapPoster show={show} {...frame} />
                </span>
              ))}
            </span>
            <span className="recap-stack-name"><span className="recap-wide">{stack.label}</span><span className="recap-narrow">{stack.short}</span></span>
          </>
        )
        return (
          <li key={stack.key} data-state={state} data-open={open === stack.key ? '' : undefined}>
            {count > 0 ? (
              <button type="button" onClick={() => onPick(stack.key)}
                aria-label={`${stack.name}: ${plural(count, 'show')}${litHere > 0 ? `, ${litHere} lit up` : ''}. ${kind === 'year' ? 'Open this year' : 'Show them'}`}
                aria-expanded={kind === 'month' ? open === stack.key : undefined} aria-controls={open === stack.key ? controls : undefined}>
                {picture}
              </button>
            ) : (
              <>
                <span className="recap-stack-still" aria-hidden="true">{picture}</span>
                <span className="sr-only">{stack.name}: {stack.future ? 'not reached yet' : 'no shows'}</span>
              </>
            )}
          </li>
        )
      })}
    </ol>
  )
}

function ChartPanel({ id, title, note, action, children }: { id: string; title: string; note: string; action?: ReactNode; children: ReactNode }) {
  return (
    <section className="recap-panel recap-poster-chart" aria-labelledby={id}>
      <div className="recap-panel-head">
        <div>
          <h3 id={id} className="recap-panel-title">{title}</h3>
          <p className="recap-panel-sub">{note}</p>
        </div>
        {action}
      </div>
      {children}
    </section>
  )
}

/** Shows listed at first in a chosen month, and the artists named beside each. */
const MONTH_SHOWS = 12
const ACTS = 4

const alsoSeen = ({ title, acts: played, festival }: AttendedShow) => {
  // A co-headliner is already in the title: "A b2b B, with B" says it twice.
  const acts = festival ? played : played.filter((name) => !title.includes(name))
  if (acts.length === 0) return null
  // Never "and 1 more": the one name takes the same room.
  const shown = acts.length > ACTS + 1 ? acts.slice(0, ACTS) : acts
  return `${festival ? '' : 'with '}${shown.join(', ')}${acts.length > shown.length ? ` and ${acts.length - shown.length} more` : ''}`
}

function MonthShows({ id, name, shows }: { id: string; name: string; shows: readonly AttendedShow[] }) {
  const [all, setAll] = useState(false)
  return (
    <div id={id} className="recap-month" role="group" aria-label={`${name}, ${plural(shows.length, 'show')}`}>
      <p className="recap-month-head"><b>{name}</b> {plural(shows.length, 'show')}</p>
      <ul className="recap-month-shows">
        {(all ? shows : shows.slice(0, MONTH_SHOWS)).map((show) => (
          <li key={show.id}>
            <span className="recap-thumb" aria-hidden="true"><RecapPoster show={show} size={48} /></span>
            <span className="recap-month-show">
              <ShowLink show={show} />
              <span>{formatInTimeZone(show.dateTime, zoneOfShow(show.zone), 'EEE, MMM d')}{show.venue && ` · ${show.venue}`}</span>
              {alsoSeen(show) && <span>{alsoSeen(show)}</span>}
            </span>
          </li>
        ))}
      </ul>
      {shows.length > MONTH_SHOWS && (
        <Button variant="outline" size="sm" className="recap-more-button" aria-expanded={all} onClick={() => setAll((value) => !value)}>
          {all ? 'Show fewer' : `Show all ${shows.length}`}
        </Button>
      )}
    </div>
  )
}

export function RecapMonthPosters({ data, lit }: { data: RecapData; lit: Lit }) {
  const { personal: me, year, monthsCovered } = data
  const [open, setOpen] = useState<string | null>(() => (me.busiestMonth ? String(me.busiestMonth.monthIndex) : null))
  const byMonth = stacked(me.shows, showMonth)
  const stacks = MONTH_NAMES.map((name, index): Stack => ({
    key: String(index), name, label: name.slice(0, 3), short: name[0], future: index >= monthsCovered,
    shows: byMonth.get(index) ?? [],
  }))
  const peaks = peaksOf(me.monthlyCounts).map((index) => MONTH_NAMES[index])
  const steady = me.equalMonthRun ? describeEqualMonthRun(me.equalMonthRun) : null
  const chosen = stacks.find((stack) => stack.key === open)
  const note = [
    'One poster is one show.',
    peaks.length > 0 && `${listNames(peaks)} ${peaks.length > 1 ? 'were' : 'was'} your busiest, with ${me.busiestMonth!.count}${peaks.length > 1 ? ' each' : ''}.`,
    steady && `${steady.figure}, ${steady.range}${steady.others ? ` (${steady.others})` : ''}.`,
  ].filter(Boolean).join(' ')
  return (
    <ChartPanel id="recap-months" title="Month by month" note={note} action={monthsCovered < 12 && (
      <span className="recap-chart-key"><span className="recap-chart-key-swatch" aria-hidden="true" />Not yet reached</span>
    )}>
      <PosterStacks kind="month" stacks={stacks} lit={lit} open={open} controls="recap-month-shows" label={`Shows you attended each month of ${year}`}
        onPick={(key) => setOpen(open === key ? null : key)} />
      {chosen && chosen.shows.length > 0 && <MonthShows key={chosen.key} id="recap-month-shows" name={chosen.name} shows={chosen.shows} />}
    </ChartPanel>
  )
}

export function RecapYearPosters({ data, lit, onPickYear }: { data: LifetimeRecap; lit: Lit; onPickYear: (year: number) => void }) {
  const { personal: me, currentYear } = data
  const byYear = stacked(me.shows, showYear)
  const stacks = me.years.map(({ year }): Stack => ({
    key: String(year), name: `${year}${year === currentYear ? ' so far' : ''}`, label: String(year), short: `’${String(year).slice(2)}`,
    shows: byYear.get(year) ?? [],
  }))
  const peaks = peaksOf(me.years.map((entry) => entry.count)).map((index) => String(me.years[index].year))
  const month = me.busiestMonth
  const months = month && month.count > 1 && month.ties.length < PEAKS_AT_MOST ? [month, ...month.ties].map((tie) => monthName(tie)) : []
  const steady = me.equalMonthRun ? describeEqualMonthRun(me.equalMonthRun, true) : null
  const note = [
    `${plural(me.totalShows, 'show')} in ${plural(me.activeYears, 'year')}.`,
    me.activeYears > 1 && peaks.length > 0 && `Your busiest ${peaks.length > 1 ? 'years were' : 'year was'} ${listNames(peaks)}, with ${me.busiestYear!.count}${peaks.length > 1 ? ' each' : ''}.`,
    months.length > 0 && `Your busiest ${months.length > 1 ? 'months were' : 'month was'} ${listNames(months)}, with ${month!.count}${months.length > 1 ? ' each' : ''}.`,
    steady && `${steady.figure}, ${steady.range}${steady.others ? ` (${steady.others})` : ''}.`,
    `${currentYear} is still in progress. Choose a year to open it.`,
  ].filter(Boolean).join(' ')
  return (
    <ChartPanel id="recap-years-chart" title="Year by year" note={note}>
      <PosterStacks kind="year" stacks={stacks} lit={lit} label="Shows you attended each year" onPick={(key) => onPickYear(Number(key))} />
    </ChartPanel>
  )
}
