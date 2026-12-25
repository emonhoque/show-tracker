'use client'

import Link from '@/components/PressLink'
import { formatInTimeZone } from 'date-fns-tz'
import { useState } from 'react'
import { CalendarX } from 'lucide-react'
import { GeneratedShowArt } from '@/components/artwork/GeneratedShowArt'
import { Badge } from '@/components/ui/badge'
import { EmptyState } from '@/components/ui/state-panel'
import { isWindowOpen } from '@/lib/companion/lifecycle'
import { offlineList, type OfflineListItem, type OfflineSnapshot } from '@/lib/offline/snapshot'
import { isCalendarTimeZone } from '@/lib/calendar-time-zone'
import { SHOW_TIME_ZONE } from '@/lib/show-calendar'
import { formatShowClock } from '@/lib/time'

/*
 * The saved list on the offline page (FT-0275): what is on now first, then everything else saved, in the order it happens.
 * Each entry opens its saved Concert Day or Festival Mode. Drawn only from the device's copy; nothing here reaches the server.
 */

const zoneOf = (item: OfflineListItem) => (isCalendarTimeZone(item.timeZone) ? item.timeZone : SHOW_TIME_ZONE)

function dateLine(item: OfflineListItem) {
  const first = formatInTimeZone(item.start, zoneOf(item), 'EEE, MMM d')
  const last = formatInTimeZone(item.end, zoneOf(item), 'EEE, MMM d')
  return first === last ? first : `${first} – ${last}`
}

export function OfflineHome({ snapshot, now }: { snapshot: OfflineSnapshot; now: Date }) {
  const items = offlineList(snapshot)
  const onNow = items.filter((item) => isWindowOpen(item, now))
  const over = items.filter((item) => !isWindowOpen(item, now) && Date.parse(item.closesAt) <= now.getTime())
  const later = items.filter((item) => !isWindowOpen(item, now) && !over.includes(item))
  return (
    <main id="main-content" tabIndex={-1} className="show-page companion-page">
      <header className="app-page-header mb-4">
        <h1 className="companion-title">Saved shows</h1>
      </header>
      {items.length === 0 ? (
        <EmptyState icon={CalendarX} title="No upcoming shows saved"
          description={`Shows you answered Going, Maybe or Not going for in the next ${snapshot.windowDays} days are saved on this device while you’re online.`} />
      ) : (
        <div className="offline-agenda-groups">
          {onNow.length > 0 && <SavedList title="On now" items={onNow} />}
          {later.length > 0 && <SavedList title={onNow.length ? 'Coming up' : 'Upcoming'} items={later} />}
          {over.length > 0 && <SavedList title="Earlier" items={over} />}
        </div>
      )}
    </main>
  )
}

function SavedList({ title, items }: { title: string; items: OfflineListItem[] }) {
  const id = `offline-${title.toLowerCase().replace(/\s+/g, '-')}`
  return (
    <section aria-labelledby={id} className="offline-agenda-section">
      <h2 id={id} className="offline-agenda-title">{title}</h2>
      <ul className="offline-agenda">
        {items.map((item) => {
          const start = new Date(item.start)
          const zone = zoneOf(item)
          const place = `${item.venue}${item.city ? `, ${item.city}` : ''}`
          return (
            <li key={`${item.kind}:${item.id}`}>
              <Link href={item.href} className="offline-row" prefetch={false}>
                <span className="offline-row-day" aria-hidden="true">
                  <span className="offline-row-month">{formatInTimeZone(start, zone, 'MMM')}</span>
                  <span className="offline-row-number">{formatInTimeZone(start, zone, 'd')}</span>
                  <span className="offline-row-weekday">{formatInTimeZone(start, zone, 'EEE')}</span>
                </span>
                <SavedArt item={item} />
                <span className="offline-row-body">
                  <span className="offline-row-title">{item.title}</span>
                  <span className="offline-row-meta">
                    {item.kind === 'festival' ? `Festival · ${dateLine(item)}` : (formatShowClock(item.start, item.timeLocal, item.timeZone) || formatInTimeZone(start, zone, 'h:mm a'))}
                  </span>
                  <span className="offline-row-meta">{place}</span>
                </span>
                {item.status === 'maybe' && <Badge variant="warning" dot>Maybe</Badge>}
                {item.status === 'not_going' && <Badge variant="outline">Not going</Badge>}
              </Link>
            </li>
          )
        })}
      </ul>
    </section>
  )
}

/** The saved poster where the device has it (the service worker answers the request from its copy), else the generated artwork. */
function SavedArt({ item }: { item: OfflineListItem }) {
  const [failed, setFailed] = useState(false)
  return (
    <span className="offline-row-art" aria-hidden="true">
      {item.poster && !failed
        // eslint-disable-next-line @next/next/no-img-element -- the saved copy answers this exact address; the image optimizer needs the network
        ? <img src={item.poster} alt="" loading="lazy" onError={() => setFailed(true)} />
        : <GeneratedShowArt decorative id={item.id} title={item.title} venue={item.venue} city={item.city} />}
    </span>
  )
}
