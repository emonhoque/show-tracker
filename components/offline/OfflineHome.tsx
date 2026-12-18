'use client'

import Link from 'next/link'
import { formatInTimeZone } from 'date-fns-tz'
import { CalendarX, ChevronRight, MicVocal, Tent } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { EmptyState } from '@/components/ui/state-panel'
import { isWindowOpen } from '@/lib/companion/lifecycle'
import { offlineList, type OfflineListItem, type OfflineSnapshot } from '@/lib/offline/snapshot'
import { SHOW_TIME_ZONE } from '@/lib/show-calendar'

/*
 * The saved list on the offline page (FT-0275): what is on now first, then everything else saved, in the order it happens.
 * Each entry opens its saved Concert Day or Festival Mode. Drawn only from the device's copy; nothing here reaches the server.
 */

function dateLine(item: OfflineListItem) {
  const first = formatInTimeZone(item.start, SHOW_TIME_ZONE, 'EEE, MMM d')
  const last = formatInTimeZone(item.end, SHOW_TIME_ZONE, 'EEE, MMM d')
  return first === last ? first : `${first} – ${last}`
}

export function OfflineHome({ snapshot, now }: { snapshot: OfflineSnapshot; now: Date }) {
  const items = offlineList(snapshot)
  const onNow = items.filter((item) => isWindowOpen(item, now))
  const later = items.filter((item) => !isWindowOpen(item, now))
  return (
    <main id="main-content" tabIndex={-1} className="show-page companion-page">
      <header className="app-page-header mb-4">
        <h1 className="companion-title">Saved shows</h1>
      </header>
      {items.length === 0 ? (
        <EmptyState icon={CalendarX} title="No upcoming shows saved"
          description={`Shows you’re Going to or marked Maybe for in the next ${snapshot.windowDays} days are saved on this device while you’re online.`} />
      ) : (
        <div className="grid gap-6">
          {onNow.length > 0 && <SavedList title="On now" items={onNow} />}
          {later.length > 0 && <SavedList title={onNow.length ? 'Coming up' : 'Upcoming'} items={later} />}
        </div>
      )}
    </main>
  )
}

function SavedList({ title, items }: { title: string; items: OfflineListItem[] }) {
  const id = `offline-${title.toLowerCase().replace(/\s+/g, '-')}`
  return (
    <section aria-labelledby={id} className="grid gap-2">
      <h2 id={id} className="text-base font-bold">{title}</h2>
      <ul className="grid gap-2">
        {items.map((item) => {
          const Icon = item.kind === 'festival' ? Tent : MicVocal
          return (
            <li key={`${item.kind}:${item.id}`}>
              <Link href={item.href} className="companion-hub-link" prefetch={false}>
                <Icon aria-hidden="true" className="size-5 shrink-0 text-primary" />
                <span className="grid min-w-0 flex-1">
                  <span className="font-semibold [overflow-wrap:anywhere]">{item.title}</span>
                  <span className="text-sm text-muted-foreground [overflow-wrap:anywhere]">
                    {dateLine(item)} · {item.venue}{item.city ? `, ${item.city}` : ''}
                  </span>
                </span>
                {item.status === 'maybe' && <Badge variant="outline">Maybe</Badge>}
                {item.status === 'not_going' && <Badge variant="outline">Not going</Badge>}
                <ChevronRight aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
              </Link>
            </li>
          )
        })}
      </ul>
    </section>
  )
}
