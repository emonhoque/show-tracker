import Link from 'next/link'
import { format, parseISO } from 'date-fns'
import { showPath } from '@/lib/show-share'
import { Badge } from '@/components/ui/badge'
import { formatClock } from '@/lib/dashboard/format'
import type { DashboardShow } from '@/lib/dashboard/types'
import { HomeArtwork } from './HomeArtwork'

export function ComingUp({ shows, today }: { shows: DashboardShow[]; today: string }) {
  if (shows.length === 0) return <p className="home-quiet">Nothing else planned. Shows you mark Going or Maybe will line up here.</p>
  const todayYear = Number(today.slice(0, 4))
  // The year is a group label, shown only where it is needed to tell calendar years apart: when the list reaches into another year.
  const years = shows.map((show) => Number(show.date.slice(0, 4)))
  const labelled = years.some((year) => year !== todayYear)
  return (
    <ul className="home-list home-agenda">
      {shows.map((show, index) => {
        const time = formatClock(show.time)
        const tentative = show.status === 'maybe'
        const day = parseISO(show.date)
        const startsYear = labelled && (index === 0 || years[index] !== years[index - 1])
        return (
          <li key={show.id} className="home-agenda-item">
            {startsYear && <p className="home-agenda-year">{years[index]}</p>}
            <Link href={showPath(show)} className="home-row" data-status={show.status} prefetch={false}>
              <span className="home-row-day" aria-hidden="true">
                <span className="home-row-day-month">{format(day, 'MMM')}</span>
                <span className="home-row-day-number">{format(day, 'd')}</span>
                <span className="home-row-day-weekday">{format(day, 'EEE')}</span>
              </span>
              <HomeArtwork src={show.artworkUrl} size="row" art={{ id: show.id, title: show.title, venue: show.venue, city: show.city }} />
              <span className="home-row-body">
                <span className="home-row-title">{show.title}</span>
                {time && <time dateTime={`${show.date}T${show.time}`} className="home-row-date">{time}</time>}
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
