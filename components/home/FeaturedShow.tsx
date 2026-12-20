import Link from 'next/link'
import { showPath } from '@/lib/show-share'
import { CalendarDays, MapPin } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { StatePanel } from '@/components/ui/state-panel'
import { countdownFor, formatClock, formatFullDate } from '@/lib/dashboard/format'
import { ticketAction } from '@/lib/tickets'
import type { DashboardShow } from '@/lib/dashboard/types'
import { HomeArtwork } from './HomeArtwork'
import { FeaturedTickets } from './FeaturedTickets'

export function FeaturedShow({ show, today }: { show: DashboardShow | null; today: string }) {
  if (!show) {
    return (
      <section aria-labelledby="home-featured-title">
        <h2 id="home-featured-title" className="sr-only">Your next show</h2>
        <StatePanel icon={CalendarDays} title="No shows planned yet" description="Mark a show as Going or Maybe and it will appear here.">
          <Button asChild><Link href="/shows">Browse shows</Link></Button>
        </StatePanel>
      </section>
    )
  }

  const tentative = show.status === 'maybe'
  const countdown = countdownFor(show.date, today)
  const time = formatClock(show.time)
  // The same context-sensitive action as the Shows page (purchase link before a ticket is secured, the
  // member's provider after). The layout is unchanged: this is still the one existing Tickets action.
  const source = { ticket_url: show.ticketUrl, ticket_provider: show.ticketProvider }
  const tickets = ticketAction(source, show.myTicket)
  const mobileTickets = ticketAction(source, show.myTicket, { mobile: true })

  return (
    <section aria-labelledby="home-featured-title" className="home-featured" data-status={show.status}>
      <HomeArtwork src={show.artworkUrl} size="featured" art={{ id: show.id, title: show.title, venue: show.venue, city: show.city }} />

      <div className="home-featured-main">
        <div className="home-eyebrow">
          <span>{tentative ? 'Your next possible show' : 'Your next show'}</span>
          <Badge variant={tentative ? 'warning' : 'success'} dot>{tentative ? 'Maybe' : 'Going'}</Badge>
        </div>
        <h2 id="home-featured-title" className="home-featured-title">{show.title}</h2>
        <div className="home-featured-meta">
          <p><CalendarDays aria-hidden="true" /><span>{formatFullDate(show.date)}{time && <> &middot; {time}</>}</span></p>
          <p><MapPin aria-hidden="true" /><span>{show.venue}, {show.city}</span></p>
        </div>
      </div>

      <p className="home-countdown">
        <span className="home-countdown-figure">{countdown.headline}</span>
        {countdown.unit && <span className="home-countdown-unit">{countdown.unit}</span>}
        {tentative && <span className="home-countdown-note">Tentative plan</span>}
      </p>

      <div className="home-featured-actions">
        <Button asChild>
          <Link href={showPath(show)}>View show</Link>
        </Button>
        {tickets && mobileTickets && <FeaturedTickets desktop={tickets} mobile={mobileTickets} />}
      </div>
    </section>
  )
}
