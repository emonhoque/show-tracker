import Link from 'next/link'
import { CalendarDays, ExternalLink, MapPin } from 'lucide-react'
import { ActionButton, Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { StatePanel } from '@/components/ui/state-panel'
import { countdownFor, formatClock, formatFullDate } from '@/lib/dashboard/format'
import type { DashboardShow } from '@/lib/dashboard/types'
import { HomeArtwork } from './HomeArtwork'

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

  return (
    <section aria-labelledby="home-featured-title" className="home-featured" data-status={show.status}>
      <HomeArtwork src={show.artworkUrl} size="featured" />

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
          <Link href={`/shows#show-${show.id}`}>View show</Link>
        </Button>
        {show.ticketUrl && (
          <ActionButton asChild>
            <a href={show.ticketUrl} target="_blank" rel="noopener noreferrer"><ExternalLink aria-hidden="true" />Tickets</a>
          </ActionButton>
        )}
      </div>
    </section>
  )
}
