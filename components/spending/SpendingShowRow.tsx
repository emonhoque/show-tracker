'use client'

import { memo, useId, useState } from 'react'
import { ChevronDown } from 'lucide-react'
import { ExpenseList } from '@/components/ExpenseEditor'
import { WholeFestivalExpenses } from '@/components/FestivalExpenses'
import { PrivateValue } from '@/components/FinancialPrivacy'
import Link from '@/components/PressLink'
import { ShowStatusBadge } from '@/components/ShowStatus'
import { Badge } from '@/components/ui/badge'
import { formatMinorUnits, type FestivalWithCosts, type MyShowStatus, type ShowCost, type ShowWithCosts } from '@/lib/costs'
import { useRemembered } from '@/lib/page-memory'
import { remembered } from '@/lib/remembered'
import { zoneOfShow } from '@/lib/show-calendar'
import { goesAhead } from '@/lib/show-lifecycle'
import { showPath } from '@/lib/show-share'

/**
 * What the member's own state is for a show that is not an attended or planned one, so a missed, undecided or RSVP-less show listed for
 * its expenses is not mistaken for an attended one. A past Going show has no label.
 */
export function showStatusLabel(isPast: boolean, status: MyShowStatus): string | null {
  if (status === 'going') return isPast ? null : 'Coming up'
  if (isPast) return 'Didn’t go'
  if (status === 'maybe') return 'Maybe'
  if (status === 'not_going') return 'Not going'
  return 'No RSVP'
}

/** "Fri, Jul 10, 2026", at the venue. One formatter per zone: it costs far more than the date it writes. */
const rowFormat = remembered((zone) => new Intl.DateTimeFormat('en-US', { timeZone: zone, weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' }))

/**
 * One show on the Spending page: its date, its total, and inside it the expense editor. A row draws again only when its own show changed.
 */
export const SpendingShowRow = memo(function SpendingShowRow({ show, festival, isPast, onCostsChanged }: {
  show: Pick<ShowWithCosts, 'id' | 'title' | 'date_time' | 'venue_time_zone' | 'venue' | 'costs' | 'my_status' | 'lifecycle_status'>
  /** The festival this show is a day of, when the member recorded expenses for the whole festival. */
  festival?: FestivalWithCosts
  isPast: boolean
  onCostsChanged: () => void
}) {
  const [expanded, setExpanded] = useRemembered(`costs:${show.id}`, false)
  const [costs, setCosts] = useState<ShowCost[]>(show.costs)
  const panelId = useId()

  // Resync local costs when the parent passes a new list (adjusted during render)
  const [prevShowCosts, setPrevShowCosts] = useState(show.costs)
  if (show.costs !== prevShowCosts) {
    setPrevShowCosts(show.costs)
    setCosts(show.costs)
  }

  const total = costs.reduce((sum, cost) => sum + cost.amount_minor, 0)
  const status = goesAhead(show) ? showStatusLabel(isPast, show.my_status) : null

  return (
    <li className="spending-row focus-inset-stack">
      {/* The row opens anywhere on it: the chevron button stretches over it (its ::after), and the title's link sits above that layer. */}
      <div className="spending-row-head">
        <div>
          <h3><Link href={showPath(show.id)} prefetch={false}>{show.title}</Link></h3>
          <p>{rowFormat(zoneOfShow(show.venue_time_zone)).format(new Date(show.date_time))} · {show.venue}</p>
          <ShowStatusBadge show={show} />
          {status && <Badge variant={status === 'Coming up' ? 'info' : 'outline'}>{status}</Badge>}
        </div>
        {total > 0 && <span className="spending-row-total"><PrivateValue size="sm">{formatMinorUnits(total)}</PrivateValue></span>}
        <button type="button" onClick={() => setExpanded(!expanded)} aria-expanded={expanded} aria-controls={expanded ? panelId : undefined} aria-label={`Expenses for ${show.title}`}>
          <ChevronDown aria-hidden="true" />
        </button>
      </div>
      {expanded && (
        <div id={panelId} className="spending-row-body">
          {/* One saved editing session (MAINT-19A) refreshes the totals once, not per expense. */}
          <ExpenseList showId={show.id} costs={costs} onChange={(saved) => { setCosts(saved); onCostsChanged() }} />
          {festival && festival.costs.length > 0 && (
            <WholeFestivalExpenses series={{ id: festival.series_id, slug: festival.slug, name: festival.name }} costs={festival.costs} />
          )}
        </div>
      )}
    </li>
  )
})
