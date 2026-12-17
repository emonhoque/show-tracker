'use client'

// The dedicated show page (/shows/[uuid], P5-09 to P5-11). It renders the same Detailed ShowCard the Shows list
// uses, so the artwork, date and venue, lineup, community attendance, the member's own RSVP and attendance, the
// ticket status and actions, calendar and share actions, and show management are one implementation (DEC-130).
// Below it come the member's own expenses, which only they can see. Journal entries arrive with Phase 7; nothing
// stands in for them. Artist, venue and member names are not links until those pages exist (P5-13).

import { useCallback, useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import Link from 'next/link'
import { CalendarX, MicVocal, Tent } from 'lucide-react'
import { DetailBackLink } from '@/components/DetailBackLink'
import { Button } from '@/components/ui/button'
import { EmptyState, ErrorState } from '@/components/ui/state-panel'
import { useToast } from '@/components/ui/toast'
import { PWAFeatures } from '@/components/PWAFeatures'
import { ProfileLoadError } from '@/components/ProfileLoadError'
import { ShowCard } from '@/components/ShowCard'
import { ShowCardSkeleton } from '@/components/ShowCardSkeleton'
import { ShowExpenses } from '@/components/ShowExpenses'
import { ShowPresales } from '@/components/ShowPresales'
import { useShowManagement } from '@/components/ShowManagement'
import { hasShowStarted } from '@/lib/attendance'
import { canEditGuests } from '@/lib/show-guests'
import { festivalCompanionPath, offersCompanionLink, showCompanionPath } from '@/lib/companion/navigation'
import { useIsClient } from '@/lib/hooks/browser-state'
import { useOwnProfile } from '@/lib/hooks/use-own-profile'
import { saveMyGuests, showUpdates } from '@/lib/show-client'
import { showPath } from '@/lib/show-share'
import type { RSVPSummary, Show } from '@/lib/types'

type LoadedShow = Show & { rsvps: RSVPSummary }
type State = { phase: 'loading' } | { phase: 'ready'; show: LoadedShow } | { phase: 'missing' } | { phase: 'error' }

export function ShowDetail({ showId }: { showId: string }) {
  const mounted = useIsClient()
  const router = useRouter()
  const { showToast } = useToast()
  const { profile, loadFailed: profileFailed, retry: retryProfile } = useOwnProfile<{ is_admin: boolean }>({ noCache: true })
  const [state, setState] = useState<State>({ phase: 'loading' })
  const [attempt, setAttempt] = useState(0)

  const load = useCallback(async (signal?: AbortSignal) => {
    try {
      const response = await fetch(`/api/shows/${showId}`, { headers: { 'Cache-Control': 'no-cache' }, signal })
      if (signal?.aborted) return
      if (response.status === 401) { router.push('/auth/login'); return }
      if (response.status === 404) { setState({ phase: 'missing' }); return }
      if (!response.ok) throw new Error('Could not load show')
      const show = await response.json() as LoadedShow
      if (!signal?.aborted) setState({ phase: 'ready', show })
    } catch (error) {
      if (signal?.aborted) return
      console.error('Error loading show:', error)
      setState({ phase: 'error' })
    }
  }, [showId, router])

  useEffect(() => {
    const request = new AbortController()
    queueMicrotask(() => { if (!request.signal.aborted) void load(request.signal) })
    return () => request.abort()
  }, [load, attempt])

  // Changing the show reloads it; deleting it leaves the page for the list.
  const management = useShowManagement({ onChanged: () => setAttempt(count => count + 1), onDeleted: () => router.replace('/shows') })

  const patchShow = (change: (show: LoadedShow) => LoadedShow) =>
    setState(current => current.phase === 'ready' ? { phase: 'ready', show: change(current.show) } : current)

  const updates = showUpdates<LoadedShow>({
    patchShow: (_showId, change) => patchShow(change),
    storeAttendance: (_showId, rsvps) => patchShow(show => ({ ...show, rsvps })),
  })

  if (profileFailed) return <ProfileLoadError onRetry={retryProfile} />

  let content
  if (!mounted || state.phase === 'loading') {
    content = <div aria-label="Loading show"><h1 className="sr-only">Loading show</h1><ShowCardSkeleton /></div>
  } else if (state.phase === 'missing') {
    content = (
      <>
        <h1 className="sr-only">Show not found</h1>
        <EmptyState icon={CalendarX} title="This show doesn’t exist"
          description="It may have been deleted, or the link is wrong."
          actionLabel="Back to shows" onAction={() => router.push('/shows')} />
      </>
    )
  } else if (state.phase === 'error') {
    content = (
      <>
        <h1 className="sr-only">Error loading show</h1>
        <ErrorState title="Could not load this show" onRetry={() => { setState({ phase: 'loading' }); setAttempt(count => count + 1) }} />
      </>
    )
  } else {
    const { show } = state
    content = (
      <>
        <ShowCard
          show={show} rsvps={show.rsvps} isPast={hasShowStarted(show.date_time)} compact={false} headingLevel="h1"
          isAdmin={profile?.is_admin ?? false}
          onEdit={management.editShow}
          onDelete={() => management.requestDelete(show)}
          onAddMerch={hasShowStarted(show.date_time) ? management.addMerch : undefined}
          onRSVPUpdate={(status) => updates.updateRsvp(show.id, status)}
          onTicketUpdate={(myTicket) => updates.updateTicket(show.id, myTicket)}
          guests={canEditGuests(show.date_time) ? {
            count: show.myGuests ?? 0,
            onChange: async (count) => {
              const saved = await saveMyGuests(show.id, count)
              patchShow(current => ({ ...current, myGuests: saved }))
              await updates.refreshAttendance(show.id)
            },
          } : undefined}
          onDuplicate={(duplicate) => {
            showToast({ title: 'Show duplicated', description: `Created a copy of “${duplicate.title}”.`, type: 'success', duration: 4000 })
            router.push(showPath(duplicate))
          }}
        />
        {offersCompanionLink(show.date_time) && (
          // Concert Day Mode (FT-0172), or Festival Mode for a festival day (FT-0174): offered until a day after the start.
          <div className="flex">
            <Button asChild variant="outline">
              {show.series?.type === 'festival'
                ? <Link href={festivalCompanionPath(show.series)}><Tent aria-hidden="true" />Open Festival Mode</Link>
                : <Link href={showCompanionPath(show)}><MicVocal aria-hidden="true" />Open Concert Day</Link>}
            </Button>
          </div>
        )}
        {!hasShowStarted(show.date_time) && <ShowPresales showId={show.id} />}
        <ShowExpenses showId={show.id} />
      </>
    )
  }

  return (
    <main id="main-content" tabIndex={-1} className="show-page">
      <DetailBackLink />
      <div className="show-detail">{content}</div>
      {management.dialogs}
      <PWAFeatures onRefresh={() => setAttempt(count => count + 1)} />
    </main>
  )
}
