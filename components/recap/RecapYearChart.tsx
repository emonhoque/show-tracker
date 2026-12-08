'use client'

// All time's attendance by year (MAINT-14): the month chart's anatomy with one column per year, years without a show
// included, and each column a button that opens that year's Recap. Above nine years a narrow screen shows one row per
// year instead (recap.css). The year still in progress is named as such.
import type { CSSProperties } from 'react'
import type { YearCount } from '@/lib/recap-stats'
import { plural } from './RecapParts'

const DENSE_ABOVE = 9

export function RecapYearChart({ id, years, currentYear, onPickYear }: {
  id: string
  years: readonly YearCount[]
  currentYear: number
  onPickYear: (year: number) => void
}) {
  const max = Math.max(1, ...years.map((entry) => entry.count))
  const ticks = max <= 2 ? [max] : [Math.ceil(max / 2), max]
  const total = years.reduce((sum, entry) => sum + entry.count, 0)
  const active = years.filter((entry) => entry.count > 0).length
  return (
    <section className="recap-panel recap-chart" aria-labelledby={id} data-dense={years.length > DENSE_ABOVE ? '' : undefined}>
      <div className="recap-panel-head">
        <div>
          <h3 id={id} className="recap-panel-title">Year by year</h3>
          <p className="recap-panel-sub">
            {total.toLocaleString('en-US')} {total === 1 ? 'show' : 'shows'} across {plural(active, 'year')} · {currentYear} is still in progress. Choose a year to open it.
          </p>
        </div>
      </div>
      <div className="recap-chart-plot">
        <div className="recap-chart-grid" aria-hidden="true">
          {ticks.map((tick) => (
            <span key={tick} className="recap-chart-line" style={{ bottom: `${(tick / max) * 100}%` }}><span>{tick}</span></span>
          ))}
        </div>
        <ol className="recap-chart-bars recap-chart-years" aria-label="Shows you attended each year"
          style={{ gridTemplateColumns: `repeat(${years.length}, minmax(0, 1fr))` }}>
          {years.map(({ year, count }) => {
            const current = year === currentYear
            const share = `${(count / max) * 100}%`
            return (
              <li key={year} className="recap-chart-month" data-state={count === 0 ? 'zero' : count === max ? 'peak' : 'value'}
                data-current={current ? '' : undefined}>
                <button type="button" style={{ '--share': share } as CSSProperties} onClick={() => onPickYear(year)}
                  title={`${year}: ${plural(count, 'show')}`} aria-label={`${year}${current ? ' so far' : ''}: ${plural(count, 'show')}. Open this year`}>
                  <span className="recap-chart-col" aria-hidden="true">
                    <span className="recap-chart-bar" style={count === 0 ? undefined : { height: share }}>
                      <span className="recap-chart-value">{count}</span>
                    </span>
                  </span>
                  <span className="recap-chart-name" aria-hidden="true">
                    <span className="recap-year-long">{year}</span>
                    <span className="recap-year-short">’{String(year).slice(2)}</span>
                  </span>
                </button>
              </li>
            )
          })}
        </ol>
      </div>
    </section>
  )
}
