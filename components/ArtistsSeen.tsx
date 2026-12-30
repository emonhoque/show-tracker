'use client'

// Artists Seen (MAINT-09.4c): which artists the member saw at a past show they marked Going. Only the member
// sees the choice. Everything is staged until Save; the server decides eligibility, conflicts and badge removals.
//
// V2.1 Task 6 (FT-0066/0067/0068/0074): the rows are sets, not artists: a back-to-back set is one row, an artist's second set
// is its own row, and a specialty set carries its label. The same dialog is the optional post-show review (`ShowReviewDialog`):
// it adds quick choices, "Not now" and "I wasn't there", and Confirm also records that the review was done. Nothing in it is
// required, and a planned set (Event Companion) is only a hint on a row, never a selection.

import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react'
import { ListChecks, TriangleAlert } from 'lucide-react'
import { Alert } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { ActionButton, Button } from '@/components/ui/button'
import { ConfirmDialog } from '@/components/ui/confirm-dialog'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { CheckboxField } from '@/components/ui/form'
import { SearchField } from '@/components/ui/search-field'
import { Skeleton } from '@/components/ui/skeleton'
import { ErrorState } from '@/components/ui/state-panel'
import { useToast } from '@/components/ui/toast'
import type { AttendancePerformance, AttendanceSheet } from '@/lib/attendance-selection'
import { tagLabel } from '@/lib/lineup-display'
import { useUnsavedWork } from '@/lib/hooks/use-unsaved-work'
import { answerKeeper, useFirstAnswer } from '@/lib/page-answers'
import { matchesSearch } from '@/lib/search'
import { clockOf } from '@/lib/companion/schedule'
import { cn } from '@/lib/utils'

/** A search field appears above this many artists. */
const SEARCH_FROM = 10

const GROUPS = [
  ['Headliner', 'Headliner'],
  ['Support', 'Support'],
  ['Local', 'Local support'],
  [null, 'Lineup'],
] as const

export interface RemovedBadge { key: string; scope_year: number | null; name: string; description: string }
interface BadgeReview { badges: RemovedBadge[]; confirmation?: string }

/** What the member has staged: whether the selection is customized, and which sets are ticked. */
export interface Draft { custom: boolean; picked: ReadonlySet<string> }

/**
 * The sets of the sheet, one row each: a back-to-back set is one row, and an artist's second set is its own. A sheet from a
 * server without sets (an older one) reads as one set per artist.
 */
export const setsOf = (sheet: AttendanceSheet): AttendancePerformance[] => sheet.performances ?? sheet.artists.map((artist) => ({
  key: artist.key, entryIds: artist.entryIds, artists: [artist.name], tag: null, b2b: false, billing: artist.billing, note: artist.note,
  selected: artist.selected, isNew: artist.isNew, planned: false, startsAt: null, stage: null,
}))

/** What the member saw at one show, as a page shows it: the lineup entries seen, and the count over sets (a back-to-back set is one). */
export interface SeenArtists { entries: ReadonlySet<string>; seen: number; total: number; /** The lineup it was counted on. */ lineupRevision: number }

export function seenFrom(sheet: AttendanceSheet): SeenArtists | null {
  if (!sheet.eligible) return null
  const rows = setsOf(sheet), seen = rows.filter((row) => row.selected)
  return { entries: new Set(seen.flatMap((row) => row.entryIds)), seen: seen.length, total: rows.length, lineupRevision: sheet.lineupRevision }
}

/**
 * The signed-in member's own Artists Seen for a show page (FT-0379): the read the sheet uses, never anyone else's. Null until it
 * is read, when the show is not one they went to, and when the read fails: the page then simply has no marks.
 */
export function useSeenArtists(showId: string, enabled: boolean, lineupRevision?: number): { seen: SeenArtists | null; reload: () => void } {
  const url = `/api/shows/${showId}/attendance`
  const first = useFirstAnswer<AttendanceSheet>(enabled ? url : null)
  const [held, setHeld] = useState<{ showId: string; seen: SeenArtists | null } | null>(() => first && { showId, seen: seenFrom(first.data) })
  const [attempt, setAttempt] = useState(0)
  // The selection that came with the page is for the lineup it came with, and until the member saves another.
  const [firstRevision] = useState(lineupRevision)
  const given = first?.current === true && attempt === 0 && lineupRevision === firstRevision
  useEffect(() => {
    if (!enabled || given) return
    const request = new AbortController()
    const keep = answerKeeper(url)
    fetch(url, { cache: 'no-store', signal: request.signal })
      .then(async (response) => {
        if (!response.ok) throw new Error('load failed')
        const sheet = await response.json() as AttendanceSheet
        if (request.signal.aborted) return
        keep(sheet)
        setHeld({ showId, seen: seenFrom(sheet) })
      })
      .catch(() => { if (!request.signal.aborted) setHeld(null) })
    return () => request.abort()
  }, [showId, url, enabled, given, lineupRevision, attempt])
  return { seen: enabled && held?.showId === showId ? held.seen : null, reload: useCallback(() => setAttempt((count) => count + 1), []) }
}

export const draftFrom = (sheet: AttendanceSheet): Draft =>
  ({ custom: sheet.custom, picked: new Set(setsOf(sheet).filter((row) => row.selected).map((row) => row.key)) })

export function hasPendingChange(sheet: AttendanceSheet, draft: Draft): boolean {
  if (draft.custom !== sheet.custom) return true
  if (!draft.custom) return false
  return setsOf(sheet).some((row) => row.selected !== draft.picked.has(row.key))
}

/**
 * The draft carried onto a changed lineup: a set stays ticked when one of its entries was ticked. A set that was not there before
 * starts as it is stored: ticked, unless the member had left its artist out.
 */
export function draftOnNewLineup(previous: AttendanceSheet, draft: Draft, next: AttendanceSheet): Draft {
  if (!draft.custom) return { custom: false, picked: new Set(setsOf(next).map((row) => row.key)) }
  const kept = setsOf(previous).filter((row) => draft.picked.has(row.key))
  const entries = new Set(kept.flatMap((row) => row.entryIds))
  const keys = new Set(kept.map((row) => row.key))
  const known = new Set(setsOf(previous).flatMap((row) => row.entryIds))
  return { custom: true, picked: new Set(setsOf(next).filter((row) => keys.has(row.key) || row.entryIds.some((id) => entries.has(id)) || (row.selected && !row.entryIds.some((id) => known.has(id)))).map((row) => row.key)) }
}

const requestBody = (sheet: AttendanceSheet, draft: Draft) => ({
  custom: draft.custom,
  entryIds: draft.custom ? setsOf(sheet).filter((row) => draft.picked.has(row.key)).flatMap((row) => row.entryIds) : [],
  lineupRevision: sheet.lineupRevision,
  stateVersion: sheet.stateVersion,
})

/** How the sheet reaches its routes. The UI Kit passes a synthetic stand-in. */
export type AttendanceRequest = (url: string, init?: RequestInit) => Promise<Response>
const overNetwork: AttendanceRequest = (url, init) => fetch(url, init)

type Problem = { kind: 'lineup' | 'attendance' } | { kind: 'failed'; message: string } | null

export type ReviewOutcome = 'confirmed' | 'dismissed' | 'removed'

const ignoreReviewState = () => {}

/** The post-show review of one show, in the same dialog. `onDone` runs once the review is settled, before the dialog closes. */
export function ShowReviewDialog({ showId, request = overNetwork, onClose, onDone }: {
  showId: string
  request?: AttendanceRequest
  onClose: () => void
  onDone: (outcome: ReviewOutcome) => void
}) {
  // Stable between renders: the sheet reloads when its callbacks change identity.
  const reviewMode = useMemo(() => ({ onDone }), [onDone])
  return <AttendanceSheetDialog showId={showId} request={request} onClose={onClose} onReview={ignoreReviewState} review={reviewMode} />
}

/**
 * "Artists Seen", in the action row of a past show the member marked Going, with the sheet it opens. The caller decides
 * eligibility for display; the server decides it for every save.
 */
export function ArtistsSeen({ showId, lineupRevision, needsReview = false, progress, request = overNetwork, onSaved }: {
  showId: string
  lineupRevision?: number
  needsReview?: boolean
  /** The count beside the words ("3 of 4"), where a page has read it. */
  progress?: Pick<SeenArtists, 'seen' | 'total'> | null
  request?: AttendanceRequest
  /** Called after a selection is saved, so a page can re-read what depends on it (an artist page's Seen by me). */
  onSaved?: () => void
}) {
  const [open, setOpen] = useState(false)
  const [review, setReview] = useState<{ revision: number; needed: boolean }>()
  const reviewDescription = useId()
  const flagged = review && review.revision >= (lineupRevision ?? 0) ? review.needed : needsReview
  return (
    <>
      <ActionButton type="button" className="artists-seen" title="Artists Seen" onClick={() => setOpen(true)} aria-describedby={flagged ? reviewDescription : undefined}>
        <ListChecks aria-hidden="true" /><span className="artists-seen-label">Artists Seen</span>
        {progress && <span className="artists-seen-progress">{progress.seen} of {progress.total}</span>}
        {flagged && <TriangleAlert aria-hidden="true" className="!size-3.5 text-warning" />}
      </ActionButton>
      {flagged && <span id={reviewDescription} className="sr-only">Lineup changed. Review the artists you saw.</span>}
      {open && <AttendanceSheetDialog showId={showId} request={request} onClose={() => setOpen(false)} onReview={setReview} onSaved={onSaved} />}
    </>
  )
}

/**
 * The optional offer right after a member marks a past show "I went" (V2.2, DEC-733): one quiet line under the buttons that
 * opens the same Artists Seen sheet, or goes away. It is never a modal, takes no focus, blocks nothing and appears only for a
 * show with a lineup to choose from (more than one artist) and only for the change made in this visit, never for a show that
 * was already marked. The Artists Seen button in the action row stays the permanent way in.
 */
export function ArtistsSeenPrompt({ showId, status, isPast, lineupSize, request = overNetwork, onSaved }: {
  showId: string
  status: string | null | undefined
  isPast: boolean
  lineupSize: number
  request?: AttendanceRequest
  onSaved?: () => void
}) {
  const [previous, setPrevious] = useState(status ?? null)
  const [offered, setOffered] = useState(false)
  const [open, setOpen] = useState(false)
  if ((status ?? null) !== previous) {
    setPrevious(status ?? null)
    setOffered(isPast && status === 'going' && lineupSize > 1)
  }
  if (!offered || status !== 'going') return null
  return (
    <>
      <div className="mt-2 grid gap-2 rounded-control bg-muted px-3 py-2 text-sm" role="status" data-slot="artists-seen-prompt">
        <p>Marked as went. Want to say which artists you saw? It&rsquo;s optional.</p>
        <div className="flex flex-wrap gap-2">
          <Button type="button" size="sm" onClick={() => setOpen(true)}><ListChecks aria-hidden="true" />Choose artists</Button>
          <Button type="button" size="sm" variant="ghost" onClick={() => setOffered(false)}>Not now</Button>
        </div>
      </div>
      {open && <AttendanceSheetDialog showId={showId} request={request} onClose={() => { setOpen(false); setOffered(false) }} onReview={ignoreReviewState} onSaved={onSaved} />}
    </>
  )
}

function AttendanceSheetDialog({ showId, request, onClose, onReview, onSaved, review }: {
  showId: string
  request: AttendanceRequest
  onClose: () => void
  onReview: (state: { revision: number; needed: boolean }) => void
  onSaved?: () => void
  review?: { onDone: (outcome: ReviewOutcome) => void }
}) {
  const { showToast } = useToast()
  const [data, setData] = useState<{ sheet: AttendanceSheet; draft: Draft } | null>(null)
  const [loadFailed, setLoadFailed] = useState(false)
  const [query, setQuery] = useState('')
  const [saving, setSaving] = useState(false)
  const [problem, setProblem] = useState<Problem>(null)
  const [removals, setRemovals] = useState<BadgeReview | null>(null)
  const [discarding, setDiscarding] = useState(false)
  const [leaving, setLeaving] = useState(false)
  /** What "Try again" repeats: the action that just failed, never another one. */
  const retry = useRef<() => void>(() => {})
  const busy = useRef(false)
  const saveButton = useRef<HTMLButtonElement>(null)

  const fetchSheet = useCallback(async (signal?: AbortSignal) => {
    const response = await request(`/api/shows/${showId}/attendance`, { cache: 'no-store', signal })
    if (!response.ok) throw new Error('load failed')
    const sheet = await response.json() as AttendanceSheet
    if (!signal?.aborted) onReview({ revision: sheet.lineupRevision, needed: sheet.eligible && setsOf(sheet).some((row) => row.isNew) })
    return sheet
  }, [showId, request, onReview])

  const load = useCallback(async (signal?: AbortSignal) => {
    try {
      const sheet = await fetchSheet(signal)
      setData({ sheet, draft: draftFrom(sheet) })
    } catch {
      if (!signal?.aborted) setLoadFailed(true)
    }
  }, [fetchSheet])

  useEffect(() => {
    const controller = new AbortController()
    queueMicrotask(() => { if (!controller.signal.aborted) void load(controller.signal) })
    return () => controller.abort()
  }, [load])

  const sheet = data?.sheet
  const draft = data?.draft
  const dirty = Boolean(sheet && draft && hasPendingChange(sheet, draft))
  useUnsavedWork(dirty)
  const editable = Boolean(sheet?.eligible) && !saving
  const rows = sheet ? setsOf(sheet) : []
  const searchable = rows.length > SEARCH_FROM
  const added = rows.filter((row) => row.isNew)
  // An added set counts already, so keeping it is an answer too: saving the same choice confirms it.
  const savable = dirty || Boolean(sheet?.custom && draft?.custom && added.length > 0)
  // "Sets" once a row is not simply one artist: a joint set, a labelled set or an artist's second set.
  const asSets = Boolean(review) || rows.some((row) => row.b2b || row.tag || rows.some((other) => other !== row && other.artists.some((name) => row.artists.includes(name))))
  const planned = rows.filter((row) => row.planned)
  const headliners = rows.filter((row) => row.billing === 'Headliner')

  const change = (next: Draft) => setData((current) => (current ? { ...current, draft: next } : current))
  const toggle = (key: string) => {
    if (!draft) return
    const picked = new Set(draft.picked)
    if (!picked.delete(key)) picked.add(key)
    change({ custom: true, picked })
  }

  const requestClose = () => {
    if (busy.current) return
    if (dirty) setDiscarding(true)
    else onClose()
  }

  /** Takes the current lineup and versions from the server, keeping or dropping what is staged. */
  const refresh = async (keepDraft: boolean) => {
    try {
      const next = await fetchSheet()
      setData((current) => ({ sheet: next, draft: current && keepDraft ? draftOnNewLineup(current.sheet, current.draft, next) : draftFrom(next) }))
      setProblem(null)
    } catch {
      setProblem({ kind: 'failed', message: 'Couldn’t reload. Your selection is still here.' })
    }
  }

  const handleRefusal = (status: number, body: Partial<BadgeReview> & { error?: string; reason?: string }) => {
    if (status === 409 && body.reason === 'badges' && body.badges?.length) {
      return setRemovals({ badges: body.badges, confirmation: body.confirmation })
    }
    setRemovals(null)
    if (status === 409 && body.reason === 'badges') {
      return setProblem({ kind: 'failed', message: body.error ?? 'Badge eligibility changed. Try saving again.' })
    }
    if (status === 409 && (body.reason === 'lineup' || body.reason === 'attendance')) return setProblem({ kind: body.reason })
    setProblem({ kind: 'failed', message: status === 403 ? body.error ?? 'This show can no longer be customized.' : 'Couldn’t save. Your selection is still here.' })
  }

  /** `acknowledged` null: ask first what would be removed. */
  const save = async (acknowledged: BadgeReview | null) => {
    if (!sheet || !draft || busy.current) return
    retry.current = () => void save(null)
    busy.current = true
    setSaving(true)
    setProblem(null)
    const send = (path: string, method: string, body: unknown) =>
      request(`/api/shows/${showId}/attendance${path}`, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
    try {
      let accepted = acknowledged
      if (!accepted) {
        const preview = await send('/preview', 'POST', requestBody(sheet, draft))
        const body = await preview.json().catch(() => ({}))
        if (!preview.ok) return handleRefusal(preview.status, body)
        if (body.badges.length > 0) return setRemovals(body)
        accepted = { badges: [] }
      }
      const response = await send('', 'PUT', {
        ...requestBody(sheet, draft),
        acknowledged: accepted.badges.map(({ key, scope_year }) => ({ key, scope_year })),
        confirmation: accepted.confirmation,
        ...(review ? { review: 'confirmed' } : {}),
      })
      const saved = await response.json().catch(() => ({})) as Partial<BadgeReview> & { error?: string; reason?: string; review?: string }
      if (!response.ok) return handleRefusal(response.status, saved)
      setRemovals(null)
      onReview({ revision: sheet.lineupRevision, needed: false })
      // The sets are saved either way. If the review itself could not be recorded the prompt stays, and the member is told so.
      const recorded = !review || saved.review === 'confirmed'
      showToast({
        title: !review ? 'Attendance saved' : recorded ? 'Thanks, your attendance is saved' : 'Saved, but the review could not be marked done',
        type: recorded ? 'success' : 'info', duration: 3000,
      })
      onSaved?.()
      if (review && recorded) review.onDone('confirmed')
      onClose()
    } catch {
      handleRefusal(0, {})
    } finally {
      busy.current = false
      setSaving(false)
    }
  }

  /** "Not now": only stops the prompt. The selection and the RSVP stay as they are. */
  const dismiss = async () => {
    if (!review || busy.current) return
    retry.current = () => void dismiss()
    busy.current = true
    setSaving(true)
    try {
      const response = await request(`/api/shows/${showId}/attendance/review`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ status: 'dismissed' }),
      })
      if (!response.ok) return setProblem({ kind: 'failed', message: 'Couldn’t save that. Try again, or close this.' })
      review.onDone('dismissed')
      onClose()
    } catch {
      setProblem({ kind: 'failed', message: 'Couldn’t save that. Try again, or close this.' })
    } finally {
      busy.current = false
      setSaving(false)
    }
  }

  /** "I wasn't there": the member's own Going RSVP is removed, the same as from the show page. */
  const notThere = async () => {
    if (!review || busy.current) return
    retry.current = () => void notThere()
    busy.current = true
    setSaving(true)
    try {
      const response = await request('/api/rsvp/remove', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ show_id: showId }),
      })
      if (!response.ok) throw new Error('remove failed')
      setLeaving(false)
      review.onDone('removed')
      onClose()
    } catch {
      setLeaving(false)
      setProblem({ kind: 'failed', message: 'Couldn’t update your RSVP. Try again.' })
    } finally {
      busy.current = false
      setSaving(false)
    }
  }

  return (
    <>
      <Dialog open onOpenChange={(next) => { if (!next) requestClose() }}>
        {/* Near full screen with margins on a phone; centred from 640px. Header and footer stay put, the list scrolls. */}
        <DialogContent
          className={cn(
            'top-[calc(env(safe-area-inset-top)+0.75rem)] flex h-[calc(100dvh-1.5rem-env(safe-area-inset-top)-env(safe-area-inset-bottom))] max-w-[calc(100%-1.5rem)] translate-y-0 flex-col gap-0 overflow-hidden p-0',
            'sm:top-1/2 sm:h-auto sm:max-h-[min(46rem,calc(100dvh-2rem))] sm:max-w-lg sm:-translate-y-1/2',
            // A searchable lineup keeps one height, so the dialog does not jump while filtering.
            searchable && 'sm:h-[min(46rem,calc(100dvh-2rem))]',
            // A short screen (a phone on its side) gives the list the room: wider, with tighter header and footer.
            '[@media(max-height:32rem)]:sm:max-h-[calc(100dvh-1rem)] [@media(max-height:32rem)]:sm:max-w-[min(42rem,calc(100%-1.5rem))]',
            searchable && '[@media(max-height:32rem)]:sm:h-[calc(100dvh-1rem)]',
          )}
        >
          <div className="shrink-0 space-y-2 border-b border-border p-4 pb-3 [@media(max-height:32rem)]:space-y-1 [@media(max-height:32rem)]:p-2" data-slot="attendance-controls">
            <DialogHeader className="min-h-9 justify-center pe-10 text-left [@media(max-height:32rem)]:min-h-11">
              <DialogTitle>{asSets ? 'Which sets did you see?' : 'Which artists did you see?'}</DialogTitle>
            </DialogHeader>
            {sheet && draft && (
              <>
                <div className="space-y-2 [@media(max-height:32rem)]:flex [@media(max-height:32rem)]:items-center [@media(max-height:32rem)]:gap-3 [@media(max-height:32rem)]:space-y-0">
                  {searchable && (
                    <div className="[@media(max-height:32rem)]:min-w-0 [@media(max-height:32rem)]:flex-1">
                      <SearchField value={query} onValueChange={setQuery} label="Search this lineup" maxLength={100} />
                    </div>
                  )}
                  <div className="flex flex-wrap items-center justify-between gap-2 [@media(max-height:32rem)]:shrink-0">
                    <p className="text-sm font-medium tabular-nums" role="status">{draft.picked.size} of {rows.length} selected</p>
                    <div className="flex gap-2">
                      <Button type="button" variant="outline" size="sm" disabled={!editable}
                        onClick={() => change({ custom: true, picked: new Set(rows.map((row) => row.key)) })}>
                        {searchable ? `Select all ${rows.length}` : 'Select all'}
                      </Button>
                      <Button type="button" variant="outline" size="sm" disabled={!editable} onClick={() => change({ custom: true, picked: new Set() })}>
                        Clear all
                      </Button>
                    </div>
                  </div>
                </div>
                <div className="flex flex-wrap items-center justify-between gap-x-3 rounded-control bg-muted px-3 py-1.5 [@media(max-height:32rem)]:py-0.5">
                  <p className="min-w-0 flex-1 text-sm">
                    <strong className="font-label">{draft.custom ? 'Custom. ' : 'Default. '}</strong>
                    {draft.custom ? `Only the ${asSets ? 'sets' : 'artists'} you select count. One added later is selected and marked New, unless you had left it out.` : `Every ${asSets ? 'set' : 'artist'} counts, including any added later.`}
                  </p>
                  {draft.custom && (
                    <Button type="button" variant="link" size="sm" className="px-0" disabled={!editable}
                      onClick={() => change({ custom: false, picked: new Set(rows.map((row) => row.key)) })}>
                      Reset to default
                    </Button>
                  )}
                </div>
                {review && (planned.length > 0 || (headliners.length > 0 && headliners.length < rows.length)) && (
                  <div className="flex flex-wrap items-center gap-2" data-slot="review-presets">
                    <span className="text-sm text-muted-foreground">Quick choices</span>
                    {planned.length > 0 && (
                      <Button type="button" variant="outline" size="sm" disabled={!editable}
                        onClick={() => change({ custom: true, picked: new Set(planned.map((row) => row.key)) })}>
                        My planned sets
                      </Button>
                    )}
                    {headliners.length > 0 && headliners.length < rows.length && (
                      <Button type="button" variant="outline" size="sm" disabled={!editable}
                        onClick={() => change({ custom: true, picked: new Set(headliners.map((row) => row.key)) })}>
                        Headliners only
                      </Button>
                    )}
                  </div>
                )}
                {draft.picked.size === 0 && <p className="text-sm text-muted-foreground">The show still counts as attended, with no {asSets ? 'sets' : 'artists'}.</p>}
              </>
            )}
          </div>

          <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain" data-slot="attendance-scroll">
            <div className="space-y-3 p-4 pb-1">
              <DialogDescription>
                {review
                  ? 'Optional. Tell us which sets you saw, or skip it. Your show attendance stays as it is unless you say you weren’t there.'
                  : `Choose the ${asSets ? 'sets' : 'artists'} you saw. Your selections update artist statistics, badges and cost-per-artist calculations without changing your show attendance.`}
              </DialogDescription>
              {sheet && !sheet.eligible && <Alert tone="info">Only a past show you marked Went can be customized.</Alert>}
              {added.length > 0 && <Alert tone="warning">{addedLines(added, asSets).map((text) => <p key={text}>{text}</p>)}</Alert>}
            </div>

            {loadFailed && !data && (
              <div className="p-4"><ErrorState title="Could not load your attendance" onRetry={() => { setLoadFailed(false); void load() }} /></div>
            )}
            {!data && !loadFailed && (
              <div className="space-y-3 p-4" role="status" aria-label="Loading your attendance">
                {Array.from({ length: 6 }, (_, i) => <Skeleton key={i} className="h-8 w-full" />)}
              </div>
            )}

            {sheet && draft && <SetChecklist rows={rows} picked={draft.picked} query={query} disabled={!editable} onToggle={toggle} />}
          </div>

          <div className="shrink-0 space-y-2 border-t border-border p-4 [@media(max-height:32rem)]:p-2" data-slot="attendance-footer">
            {problem?.kind === 'lineup' && (
              <Alert tone="warning">
                <p>The lineup was edited while you were choosing, so nothing was saved. Your choices are kept for artists still listed.</p>
                <Button type="button" variant="outline" size="sm" className="mt-2" onClick={() => void refresh(true)}>Review updated lineup</Button>
              </Alert>
            )}
            {problem?.kind === 'attendance' && (
              <Alert tone="warning">
                <p>You saved a different selection for this show somewhere else.</p>
                <div className="mt-2 flex flex-wrap gap-2">
                  <Button type="button" variant="outline" size="sm" onClick={() => void refresh(true)}>Keep what’s here</Button>
                  <Button type="button" variant="outline" size="sm" onClick={() => void refresh(false)}>Use the saved one</Button>
                </div>
              </Alert>
            )}
            {problem?.kind === 'failed' && (
              <Alert tone="danger">
                <p>{problem.message}</p>
                <Button type="button" variant="outline" size="sm" className="mt-2" disabled={saving || (!review && !savable)} onClick={() => retry.current()}>Try again</Button>
              </Alert>
            )}
            {review ? (
              <div className="flex flex-wrap items-center justify-between gap-2">
                <Button type="button" variant="link" size="sm" className="px-0" disabled={saving || !sheet?.eligible} onClick={() => setLeaving(true)}>
                  I wasn’t there
                </Button>
                <div className="flex gap-2">
                  <Button type="button" variant="outline" onClick={() => void dismiss()} disabled={saving}>Not now</Button>
                  <Button ref={saveButton} type="button" onClick={() => void save(null)} loading={saving} disabled={!editable || problem?.kind === 'lineup' || problem?.kind === 'attendance'}>
                    {saving ? 'Saving…' : 'Confirm'}
                  </Button>
                </div>
              </div>
            ) : (
              <div className="flex justify-end gap-2">
                <Button type="button" variant="outline" onClick={requestClose} disabled={saving}>Cancel</Button>
                <Button ref={saveButton} type="button" onClick={() => void save(null)} loading={saving} disabled={!editable || !savable || problem?.kind === 'lineup' || problem?.kind === 'attendance'}>
                  {saving ? 'Saving…' : 'Save'}
                </Button>
              </div>
            )}
          </div>
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={removals !== null}
        onOpenChange={(next) => { if (!next && !busy.current) setRemovals(null) }}
        title={removals?.badges.length === 1 ? 'Saving removes 1 badge' : `Saving removes ${removals?.badges.length ?? 0} badges`}
        description={(
          <>
            With this selection you no longer meet the requirement:
            <span className="mt-2 block max-h-48 overflow-y-auto rounded-control border border-border p-3 text-foreground">
              {removals?.badges.map((badge) => (
                <span key={`${badge.key}:${badge.scope_year}`} className="block py-0.5">
                  <strong>{badge.name}{badge.scope_year ? ` (${badge.scope_year})` : ''}</strong>
                  {badge.description && ` · ${badge.description}`}
                </span>
              ))}
            </span>
            <span className="mt-2 block">You can earn it again if you qualify later.</span>
          </>
        )}
        confirmLabel={removals?.badges.length === 1 ? 'Save and remove badge' : 'Save and remove badges'}
        loadingLabel="Saving…"
        cancelLabel="Keep editing"
        loading={saving}
        onConfirm={() => void save(removals)}
        // Save started this, but was disabled while the warning was prepared, so focus is sent back to it here.
        onCloseAutoFocus={(event) => {
          if (!saveButton.current) return
          event.preventDefault()
          saveButton.current.focus()
        }}
      />

      <ConfirmDialog
        open={leaving}
        onOpenChange={(next) => { if (!next && !busy.current) setLeaving(false) }}
        title="Remove this show from what you attended?"
        description="Your Going RSVP is removed, so this show stops counting as attended. Badges you already earned are kept."
        confirmLabel="I wasn’t there"
        loadingLabel="Updating…"
        cancelLabel="Keep it"
        loading={saving}
        onConfirm={() => void notThere()}
      />

      <ConfirmDialog
        open={discarding}
        onOpenChange={setDiscarding}
        title="Discard changes?"
        description="Your selection for this show has not been saved."
        confirmLabel="Discard"
        cancelLabel="Keep editing"
        onConfirm={() => { setDiscarding(false); onClose() }}
      />
    </>
  )
}

/**
 * What was added since the member last saved: what counts by now, what stays out because they had left it out (MIG-140), and what else is not
 * selected. One is named; several are counted, and the list marks them New.
 */
export function addedLines(added: readonly AttendancePerformance[], asSets: boolean): string[] {
  const line = (rows: readonly AttendancePerformance[], one: (name: string) => string, many: (count: string) => string) => (
    rows.length === 0 ? [] : [rows.length === 1 ? one(`${rows[0].artists.join(' b2b ')}${rows[0].tag ? ` (${rows[0].tag})` : ''}`) : many(`${rows.length} ${asSets ? 'sets' : 'artists'}`)])
  const lines = [
    ...line(added.filter((row) => row.selected),
      (name) => `${name} was added to this lineup and already counts for you. Deselect it if you did not see it.`,
      (count) => `${count} were added to this lineup and already count for you. Deselect what you did not see.`),
    ...line(added.filter((row) => !row.selected && row.leftOut),
      (name) => `${name} was added to this lineup again. You had left it out, so it is not selected and does not count.`,
      (count) => `${count} you had left out were added to this lineup again. They are not selected and do not count.`),
    ...line(added.filter((row) => !row.selected && !row.leftOut),
      (name) => `${name} was added to this lineup and is not selected. Select it if you saw it.`,
      (count) => `${count} were added to this lineup and are not selected. Select what you saw.`),
  ]
  return [...lines, 'Save to confirm your selection.']
}

/** The sets by billing. The whole row toggles; filtering hides rows and never changes what is ticked. */
export function SetChecklist({ rows, picked, query, disabled, onToggle }: {
  rows: AttendancePerformance[]
  picked: ReadonlySet<string>
  query: string
  disabled: boolean
  onToggle: (key: string) => void
}) {
  const shown = rows.filter((row) => matchesSearch([...row.artists, row.tag, row.note], query))
  if (shown.length === 0) {
    return <p className="p-6 text-center text-sm text-muted-foreground">No set matches “{query}”. Your selection is unchanged.</p>
  }
  return (
    <div className="pb-2">
      {GROUPS.map(([billing, label]) => {
        const group = shown.filter((row) => (row.billing ?? null) === billing)
        if (group.length === 0) return null
        return (
          <fieldset key={label} className="min-w-0">
            <legend className="w-full px-4 pt-3 pb-1 text-[0.6875rem] font-label tracking-label text-muted-foreground uppercase">{label}</legend>
            {group.map((row) => (
              <CheckboxField
                key={row.key}
                className="mx-2 min-w-0 px-2 hover:bg-accent"
                checked={picked.has(row.key)}
                disabled={disabled}
                onChange={() => onToggle(row.key)}
                data-b2b={row.b2b ? 'true' : undefined}
                label={(
                  <span className="flex flex-wrap items-center gap-x-2 gap-y-1 [overflow-wrap:anywhere]">
                    {row.artists.join(' b2b ')}
                    {tagLabel(row.tag) && <Badge variant="outline">{tagLabel(row.tag)}</Badge>}
                    {row.planned && <Badge variant="info">Planned</Badge>}
                    {row.isNew && <Badge variant="warning">New</Badge>}
                  </span>
                )}
                description={[row.note, setTime(row)].filter(Boolean).join(' · ') || undefined}
              />
            ))}
          </fieldset>
        )
      })}
    </div>
  )
}

/** "9:30 PM · Main stage" for a set that is on the published timetable. */
function setTime(row: AttendancePerformance): string | null {
  if (!row.startsAt && !row.stage) return null
  const at = row.startsAt ? clockOf(row.startsAt, row.zone) : null
  return [at, row.stage].filter(Boolean).join(' · ')
}
