'use client'

// The member's month-by-month attendance (Phase 8 refinement): a full-width bar chart with a value on every bar, light
// gridlines, a visible zero for a month with no shows and, in the current year, a distinct "not yet" column for the
// months still to come. Eastern months come from lib/recap-stats.ts. Each month carries its own text for assistive
// technology and a native hover title; the summary line states the total, active months and the busiest month.
import { MONTH_NAMES, type EqualMonthRun } from '@/lib/recap-stats'
import { describeEqualMonthRun } from '@/components/recap/stories'
import { plural } from './RecapParts'

const SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

export function RecapMonthChart({ id, counts, year, monthsCovered, equalRun = null }: {
  id: string
  counts: readonly number[]
  year: number
  /** 12 for a finished year; otherwise the months through the current Eastern month. */
  monthsCovered: number
  /** The year's run of the same positive count in consecutive months (FT-0194): named in the summary, marked under the bars. */
  equalRun?: EqualMonthRun | null
}) {
  const max = Math.max(1, ...counts)
  const ticks = max <= 2 ? [max] : [Math.ceil(max / 2), max]
  const total = counts.reduce((sum, count) => sum + count, 0)
  const active = counts.filter((count) => count > 0).length
  const peak = Math.max(...counts)
  const peaks = counts.flatMap((count, index) => (count === peak && peak > 0 ? [MONTH_NAMES[index]] : []))
  const upcoming = 12 - monthsCovered
  const steady = equalRun ? describeEqualMonthRun(equalRun) : null
  // The run lies inside the year it was found in; a run from another year (never passed here) would mark nothing.
  const inRun = (index: number) => !!equalRun && equalRun.from.year === year && index >= equalRun.from.monthIndex && index <= equalRun.to.monthIndex
  return (
    <section className="recap-panel recap-chart" aria-labelledby={id}>
      <div className="recap-panel-head">
        <div>
          <h3 id={id} className="recap-panel-title">Month by month</h3>
          <p className="recap-panel-sub">
            {plural(total, 'show')} across {plural(active, 'active month')}
            {peaks.length > 0 && ` · busiest ${peaks.length > 1 ? `${peaks.slice(0, -1).join(', ')} and ${peaks.at(-1)} (tied)` : peaks[0]}`}
            {steady && ` · ${steady.figure}, ${steady.range}`}
          </p>
        </div>
        {upcoming > 0 && (
          <span className="recap-chart-key"><span className="recap-chart-key-swatch" aria-hidden="true" />Not yet reached</span>
        )}
      </div>
      <div className="recap-chart-plot">
        <div className="recap-chart-grid" aria-hidden="true">
          {ticks.map((tick) => (
            <span key={tick} className="recap-chart-line" style={{ bottom: `${(tick / max) * 100}%` }}><span>{tick}</span></span>
          ))}
        </div>
        <ol className="recap-chart-bars" aria-label={`Shows you attended each month of ${year}`}>
          {counts.map((count, index) => {
            const future = index >= monthsCovered
            const state = future ? 'future' : count === 0 ? 'zero' : count === peak ? 'peak' : 'value'
            const text = future ? 'not reached yet' : plural(count, 'show')
            return (
              <li key={SHORT[index]} className="recap-chart-month" data-state={state} data-run={inRun(index) ? '' : undefined}
                title={`${MONTH_NAMES[index]} ${year}: ${text}${inRun(index) ? ' (steady run)' : ''}`}>
                <span className="recap-chart-col" aria-hidden="true">
                  {!future && (
                    <span className="recap-chart-bar" style={count === 0 ? undefined : { height: `${(count / max) * 100}%` }}>
                      <span className="recap-chart-value">{count}</span>
                    </span>
                  )}
                </span>
                <span className="recap-chart-name" aria-hidden="true">{SHORT[index]}</span>
                <span className="sr-only">{MONTH_NAMES[index]}: {text}</span>
              </li>
            )
          })}
        </ol>
      </div>
    </section>
  )
}
