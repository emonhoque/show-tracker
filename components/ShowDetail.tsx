'use client'

// The dedicated show page (/shows/[uuid], P5-09 to P5-11). ShowOverview lays it out as a page: one header with the facts, the
// member's own answer, the lineup and the names (FT-0379), then presales and the member's own expenses, which only they can see. It
// uses the same interactions, RSVP, ticket, attendance and action components as the Shows list card, so the behaviour is one
// implementation (DEC-130). A festival day also reads its festival, for the other days and for when Festival Mode opens; without that
// read the page works on its own day. Journal entries arrive with Phase 7; nothing stands in for them.

import { useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import { CalendarX } from 'lucide-react'
import { CorrectionWorkCard } from '@/components/corrections/ReportCorrection'
import { useCorrectionWork } from '@/components/corrections/useCorrectionWork'
import { DetailBackLink } from '@/components/DetailBackLink'
import { Button } from '@/components/ui/button'
import { EmptyState, ErrorState } from '@/components/ui/state-panel'
import { useFeature } from '@/components/features/FeatureVisibility'
import { useToast } from '@/components/ui/toast'
import { PageContent } from '@/components/PageContent'
import { PWAFeatures } from '@/components/PWAFeatures'
import { recentOf, useRecordRecentlyViewed } from '@/components/search/RecentlyViewed'
import { ProfileLoadError } from '@/components/ProfileLoadError'
import { ShowOverview, type FestivalDay } from '@/components/ShowOverview'
import { ShowCardSkeleton } from '@/components/ShowCardSkeleton'
import { ShowExpenses } from '@/components/ShowExpenses'
import { ShowPresales } from '@/components/ShowPresales'
import { useShowManagement } from '@/components/ShowManagement'
import { hasShowStarted, tookPlace } from '@/lib/attendance'
import { mayWith, profileAccess } from '@/lib/permissions'
import { useAdminStatus } from '@/lib/hooks/use-admin-status'
import { usePageLoad } from '@/lib/hooks/use-page-load'
import { useReturnedScroll, useReturnMemory } from '@/lib/navigation-history'
import { answerKeeper, useFirstAnswer, useOpensDrawn } from '@/lib/page-answers'
import { showUpdates } from '@/lib/show-client'
import { showPath } from '@/lib/show-share'
import type { RSVPSummary, Show } from '@/lib/types'

type LoadedShow = Show & { rsvps: RSVPSummary }

export function ShowDetail({ showId }: { showId: string }) {
  const drawn = useOpensDrawn()
  const router = useRouter()
  const { showToast } = useToast()
  const spending = useFeature('spending')
  const { profile, loadFailed: profileFailed, retry: retryProfile } = useAdminStatus()
  const { state, reload, retry, setData: patchShow } = usePageLoad<LoadedShow>(`/api/shows/${showId}`, { subject: 'show' })
  const memory = useReturnMemory(`show:${showId}`)
  useReturnedScroll(memory, state.phase === 'ready')

  // The festival's days, with the read its own page uses.
  const festivalId = state.phase === 'ready' && state.data.series?.type === 'festival' ? state.data.series.id : null
  const festivalUrl = festivalId && `/api/series/${festivalId}`
  const known = useFirstAnswer<{ shows: FestivalDay[] }>(festivalUrl)
  const [festival, setFestival] = useState<{ id: string; days: FestivalDay[] | null } | undefined>(() => (festivalId && known ? { id: festivalId, days: known.data.shows } : undefined))
  const [festivalReads, setFestivalReads] = useState(0)
  const festivalGiven = known?.current === true && festivalReads === 0
  useEffect(() => {
    if (!festivalId || !festivalUrl || festivalGiven) return
    const request = new AbortController()
    const keep = answerKeeper(festivalUrl)
    fetch(festivalUrl, { signal: request.signal })
      .then(async (response) => {
        if (!response.ok) throw new Error('Could not load the festival')
        const body = await response.json() as { shows: FestivalDay[] }
        if (request.signal.aborted) return
        keep(body)
        setFestival({ id: festivalId, days: body.shows })
      })
      .catch(() => { if (!request.signal.aborted) setFestival({ id: festivalId, days: null }) })
    return () => request.abort()
  }, [festivalId, festivalUrl, festivalGiven, festivalReads])
  const readAgain = () => { reload(); setFestivalReads((count) => count + 1) }

  const access = profileAccess(profile), mayRecycle = mayWith(access, 'shows.recycle')
  // Changing the show reloads it; deleting it leaves the page for the list.
  const management = useShowManagement({ onChanged: readAgain, onDeleted: () => router.replace('/shows'), mayRecycle, mayGroup: mayWith(access, 'groups.manage') })

  // Opened from a correction, by whoever answers it.
  const work = useCorrectionWork(mayWith(access, 'shows.manage'))

  const updates = showUpdates<LoadedShow>({
    patchShow: (_showId, change) => patchShow(change),
    storeAttendance: (_showId, rsvps) => patchShow(show => ({ ...show, rsvps })),
  })

  useRecordRecentlyViewed(state.phase === 'ready' ? recentOf.show(state.data) : null)

  if (profileFailed) return <ProfileLoadError page="This show" onRetry={retryProfile} />

  let content
  if (!drawn || state.phase === 'loading') {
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
        <ErrorState title="Could not load this show" onRetry={retry} />
      </>
    )
  } else {
    const show = state.data
    content = (
      <>
        {work.state && (
          <CorrectionWorkCard work={work}>
            <Button type="button" variant="outline" onClick={() => management.editShow(show)}>Edit show</Button>
          </CorrectionWorkCard>
        )}
        <ShowOverview
          show={show} rsvps={show.rsvps} isPast={hasShowStarted(show.date_time)}
          isAdmin={profile?.is_admin ?? false} mayRecycle={mayRecycle}
          festivalDays={festival?.id === festivalId ? festival?.days : undefined}
          onEdit={management.editShow}
          onDelete={() => management.requestDelete(show)}
          onChangeStatus={management.changeStatus}
          onAddMerch={tookPlace(show) ? management.addMerch : undefined}
          onRSVPUpdate={(status) => updates.updateRsvp(show.id, status)}
          onTicketUpdate={(myTicket) => updates.updateTicket(show.id, myTicket)}
          onNewerLineup={readAgain}
          onGuestsUpdate={(guests) => updates.updateGuests(show.id, guests)}
          onDuplicate={(duplicate) => {
            showToast({ title: 'Show duplicated', description: `Created a copy of “${duplicate.title}”.`, type: 'success', duration: 4000 })
            router.push(showPath(duplicate))
          }}
        >
          {(show.lifecycle_status ? show.lifecycle_status === 'postponed' : !hasShowStarted(show.date_time)) && <ShowPresales showId={show.id} />}
          {spending && <ShowExpenses showId={show.id} festival={show.series?.type === 'festival' ? { id: show.series.id, slug: show.series.slug, name: show.series.name } : null} />}
        </ShowOverview>
      </>
    )
  }

  return (
    <main id="main-content" tabIndex={-1} className="show-page">
      <DetailBackLink />
      <PageContent memory={memory} className="show-detail">{content}</PageContent>
      {management.dialogs}
      <PWAFeatures onRefresh={readAgain} />
    </main>
  )
}
