import Link from 'next/link'
import { showPath } from '@/lib/show-share'
import { Badge } from '@/components/ui/badge'
import { formatClock, formatShortDate } from '@/lib/dashboard/format'
import type { DashboardShow } from '@/lib/dashboard/types'
import { HomeArtwork } from './HomeArtwork'

export function ComingUp({ shows, today }: { shows: DashboardShow[]; today: string }) {
  if (shows.length === 0) return <p className="home-quiet">Nothing else planned. Shows you mark Going or Maybe will line up here.</p>
  const todayYear = Number(today.slice(0, 4))
  return (
    <ul className="home-list">
      {shows.map((show) => {
        const time = formatClock(show.time)
        const tentative = show.status === 'maybe'
        return (
          <li key={show.id}>
            <Link href={showPath(show)} className="home-row" data-status={show.status} prefetch={false}>
              <HomeArtwork src={show.artworkUrl} size="row" art={{ id: show.id, title: show.title, venue: show.venue, city: show.city }} />
              <span className="home-row-body">
                <span className="home-row-title">{show.title}</span>
                <time dateTime={show.date} className="home-row-date">
                  {formatShortDate(show.date, todayYear)}{time && <> &middot; {time}</>}
                </time>
                <span className="home-row-venue">{show.venue}, {show.city}</span>
              </span>
              <Badge variant={tentative ? 'warning' : 'success'} dot className="home-row-status">{tentative ? 'Maybe' : 'Going'}</Badge>
            </Link>
          </li>
        )
      })}
    </ul>
  )
}
