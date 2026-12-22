'use client'

import { Fragment } from 'react'
import { monthLabel, type MonthCount } from '@/lib/show-months'

/**
 * The months of the list as one quiet line of text (FT-0376): the year, then each month with its number of shows, in the list's
 * own order. A month goes to its part of the list. A list of one month needs no index.
 */
export function ShowMonthIndex({ months, going, onGoTo }: {
  months: readonly MonthCount[]
  /** The month on its way: its shows are still loading. */
  going: string | null
  onGoTo: (month: string) => void
}) {
  if (months.length < 2) return null
  return (
    <nav className="show-months focus-inset" aria-label="Go to a month">
      {months.map(({ month, shows }, index) => (
        <Fragment key={month}>
          {month.slice(0, 4) !== months[index - 1]?.month.slice(0, 4) && <span className="show-months-year" aria-hidden="true">{month.slice(0, 4)}</span>}
          <button type="button" onClick={() => onGoTo(month)} aria-busy={going === month || undefined}
            aria-label={`${monthLabel(month)}, ${shows} show${shows === 1 ? '' : 's'}`}>
            {monthLabel(month).slice(0, 3)} <span>{shows}</span>
          </button>
        </Fragment>
      ))}
    </nav>
  )
}
