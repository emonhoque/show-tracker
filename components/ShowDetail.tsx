'use client'

// The dedicated show page (/shows/[uuid], P5-09 to P5-11). ShowOverview lays it out as a page: masthead, the way into
// Concert Day, lineup beside the member's plan. It uses the same interactions, RSVP, ticket, attendance and action
// components as the Shows list card, so the behaviour is one implementation (DEC-130). Presales and the member's own
// expenses, which only they can see, sit under the lineup. Journal entries arrive with Phase 7; nothing
// stands in for them. Artist, venue and member names are not links until those pages exist (P5-13).

import { useCallback, useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import { CalendarX } from 'lucide-react'
import { DetailBackLink } from '@/components/DetailBackLink'
import { EmptyState, ErrorState } from '@/components/ui/state-panel'
import { useToast } from '@/components/ui/toast'
import { PWAFeatures } from '@/components/PWAFeatures'
import { recentOf, useRecordRecentlyViewed } from '@/components/search/RecentlyViewed'
import { ProfileLoadError } from '@/components/ProfileLoadError'
import { ShowOverview } from '@/components/ShowOverview'
import { ShowCardSkeleton } from '@/components/ShowCardSkeleton'
import { ShowExpenses } from '@/components/ShowExpenses'
import { ShowPresales } from '@/components/ShowPresales'
import { useShowManagement } from '@/components/ShowManagement'
import { hasShowStarted } from '@/lib/attendance'
import { useIsClient } from '@/lib/hooks/browser-state'
import { useAdminStatus } from '@/lib/hooks/use-admin-status'
import { showUpdates } from '@/lib/show-client'
import { showPath } from '@/lib/show-share'
import type { RSVPSummary, Show } from '@/lib/types'

type LoadedShow = Show & { rsvps: RSVPSummary }
type State = { phase: 'loading' } | { phase: 'ready'; show: LoadedShow } | { phase: 'missing' } | { phase: 'error' }

export function ShowDetail({ showId }: { showId: string }) {
  const mounted = useIsClient()
  const router = useRouter()
  const { showToast } = useToast()
  const { profile, loadFailed: profileFailed, retry: retryProfile } = useAdminStatus()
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
  const management = useShowManagement({ onChanged: () => setAttempt(count => count + 1), onDeleted: () => router.replace('/shows'), isAdmin: profile?.is_admin ?? false })

  const patchShow = (change: (show: LoadedShow) => LoadedShow) =>
    setState(current => current.phase === 'ready' ? { phase: 'ready', show: change(current.show) } : current)

  const updates = showUpdates<LoadedShow>({
    patchShow: (_showId, change) => patchShow(change),
    storeAttendance: (_showId, rsvps) => patchShow(show => ({ ...show, rsvps })),
  })

  useRecordRecentlyViewed(state.phase === 'ready' ? recentOf.show(state.show) : null)

  if (profileFailed) return <ProfileLoadError page="This show" onRetry={retryProfile} />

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
        <ShowOverview
          show={show} rsvps={show.rsvps} isPast={hasShowStarted(show.date_time)}
          isAdmin={profile?.is_admin ?? false}
          onEdit={management.editShow}
          onDelete={() => management.requestDelete(show)}
          onAddMerch={hasShowStarted(show.date_time) ? management.addMerch : undefined}
          onRSVPUpdate={(status) => updates.updateRsvp(show.id, status)}
          onTicketUpdate={(myTicket) => updates.updateTicket(show.id, myTicket)}
          onGuestsUpdate={(guests) => updates.updateGuests(show.id, guests)}
          onDuplicate={(duplicate) => {
            showToast({ title: 'Show duplicated', description: `Created a copy of “${duplicate.title}”.`, type: 'success', duration: 4000 })
            router.push(showPath(duplicate))
          }}
        >
          {!hasShowStarted(show.date_time) && <ShowPresales showId={show.id} />}
          <ShowExpenses showId={show.id} festival={show.series?.type === 'festival' ? { id: show.series.id, slug: show.series.slug, name: show.series.name } : null} />
        </ShowOverview>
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
