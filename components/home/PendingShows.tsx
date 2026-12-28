import { ArrowRight } from 'lucide-react'
import Link from '@/components/PressLink'
import { ShowStatusBadge } from '@/components/ShowStatus'
import type { PendingShow } from '@/lib/dashboard/types'
import { dateInstead } from '@/lib/show-lifecycle-text'

/** More than this is a list, and the Shows page has it. */
const SHOWN = 3

/** The member's shows that were postponed or cancelled: a line each under the plans, never one of them (FT-0293). */
export function PendingShows({ shows }: { shows: readonly PendingShow[] }) {
  if (shows.length === 0) return null
  return (
    <section className="home-pending" aria-labelledby="home-pending-title">
      <h2 id="home-pending-title" className="sr-only">Postponed and cancelled</h2>
      <ul>
        {shows.slice(0, SHOWN).map((show) => {
          const dated = { date_time: show.startsAt, venue_time_zone: show.zone, lifecycle_status: show.status }
          return (
            <li key={show.id}>
              <ShowStatusBadge show={dated} />
              <p><Link href={show.href}>{show.title}</Link><span>{dateInstead(dated)}</span></p>
            </li>
          )
        })}
      </ul>
      {shows.length > SHOWN && <Link href="/shows" className="home-more-link">{shows.length - SHOWN} more<ArrowRight aria-hidden="true" /></Link>}
    </section>
  )
}
