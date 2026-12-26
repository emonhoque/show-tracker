'use client'

import { useEffect, useState } from 'react'
import Link from '@/components/PressLink'
import { useRouter } from 'next/navigation'
import { ChevronRight, MicVocal, Sparkles, Tent } from 'lucide-react'
import { Skeleton } from '@/components/ui/skeleton'
import { EmptyState, ErrorState } from '@/components/ui/state-panel'
import { useNow } from '@/components/companion/useCompanionNav'
import { isWindowOpen } from '@/lib/show-lifecycle'
import type { CompanionNavEvent } from '@/lib/companion/navigation'
import { clockWithZone } from '@/lib/companion/schedule'
import { untilText } from '@/lib/companion/status'
import { useOpensDrawn } from '@/lib/page-answers'

/*
 * The companion hub (FT-0171): the navigation's one companion entry leads here when several shows or festivals the member
 * plans to attend are on at once. It lists what is open now, then what opens within the next day, and says plainly when
 * nothing is on.
 */
export function CompanionHub({ initialEvents }: { initialEvents: CompanionNavEvent[] }) {
  const drawn = useOpensDrawn()
  const router = useRouter()
  const now = useNow()
  const [events, setEvents] = useState<CompanionNavEvent[] | null>(initialEvents)
  const [failed, setFailed] = useState(false)
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    // The first answer came with the page; only a retry asks the server again.
    if (attempt === 0) return
    const request = new AbortController()
    queueMicrotask(async () => {
      try {
        const response = await fetch('/api/companion', { headers: { 'Cache-Control': 'no-cache' }, signal: request.signal })
        if (response.status === 401) { router.push('/auth/login'); return }
        if (!response.ok) throw new Error('Could not load')
        const body = await response.json() as { events: CompanionNavEvent[] }
        if (!request.signal.aborted) { setEvents(body.events); setFailed(false) }
      } catch {
        if (!request.signal.aborted) setFailed(true)
      }
    })
    return () => request.abort()
  }, [router, attempt])

  const open = (events ?? []).filter((event) => isWindowOpen(event, now))
  const soon = (events ?? []).filter((event) => !isWindowOpen(event, now) && Date.parse(event.opensAt) > now.getTime())

  let content: React.ReactNode
  if (!drawn || (!events && !failed)) {
    content = <div aria-label="Loading" className="grid gap-3"><Skeleton className="h-16 w-full rounded-card" /><Skeleton className="h-16 w-full rounded-card" /></div>
  } else if (failed) {
    content = <ErrorState title="Could not load today’s shows" onRetry={() => { setEvents(null); setFailed(false); setAttempt((count) => count + 1) }} />
  } else if (open.length === 0 && soon.length === 0) {
    content = (
      <EmptyState icon={Sparkles} title="Nothing on today"
        description="On the day of a show you’re going to, Concert Day opens here with the schedule, your ticket, directions and a checklist."
        actionLabel="Browse shows" onAction={() => router.push('/shows')} />
    )
  } else {
    content = (
      <div className="grid gap-6">
        {open.length > 0 && <EventList title="Open now" events={open} now={now} />}
        {soon.length > 0 && <EventList title="Coming up" events={soon} now={now} />}
      </div>
    )
  }

  return (
    <main id="main-content" tabIndex={-1} className="show-page companion-page">
      <header className="app-page-header mb-4">
        <h1 className="companion-title">Today</h1>
      </header>
      {content}
    </main>
  )
}

function EventList({ title, events, now }: { title: string; events: CompanionNavEvent[]; now: Date }) {
  const id = `companion-hub-${title.toLowerCase().replace(/\s+/g, '-')}`
  return (
    <section aria-labelledby={id} className="grid gap-2">
      <h2 id={id} className="text-base font-bold">{title}</h2>
      <ul className="grid gap-2">
        {events.map((event) => {
          const Icon = event.kind === 'festival' ? Tent : MicVocal
          const opens = Date.parse(event.opensAt) - now.getTime()
          return (
            <li key={`${event.kind}:${event.id}`}>
              <Link href={event.href} className="companion-hub-link">
                <Icon aria-hidden="true" className="size-5 shrink-0 text-primary" />
                <span className="grid min-w-0 flex-1">
                  <span className="font-semibold [overflow-wrap:anywhere]">{event.title}</span>
                  <span className="text-sm text-muted-foreground">
                    {[event.kind === 'festival' ? 'Festival Mode' : 'Concert Day', event.startsAt && `Show ${clockWithZone(event.startsAt, event.zone)}`, event.venue].filter(Boolean).join(' · ')}{opens > 0 ? ` · opens ${untilText(opens)}` : ''}
                  </span>
                </span>
                <ChevronRight aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
              </Link>
            </li>
          )
        })}
      </ul>
    </section>
  )
}
