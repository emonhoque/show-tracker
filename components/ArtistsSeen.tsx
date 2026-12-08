'use client'

// Artists Seen (MAINT-09.4c): which artists the member saw at a past show they marked Going. Only the member
// sees the choice. Everything is staged until Save; the server decides eligibility, conflicts and badge removals.

import { useCallback, useEffect, useId, useRef, useState } from 'react'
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
import type { AttendanceArtist, AttendanceSheet } from '@/lib/attendance-selection'
import { matchesSearch } from '@/lib/search'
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

/** What the member has staged: whether the selection is customized, and which artists are ticked. */
export interface Draft { custom: boolean; picked: ReadonlySet<string> }

export const draftFrom = (sheet: AttendanceSheet): Draft =>
  ({ custom: sheet.custom, picked: new Set(sheet.artists.filter((artist) => artist.selected).map((artist) => artist.key)) })

export function hasPendingChange(sheet: AttendanceSheet, draft: Draft): boolean {
  if (draft.custom !== sheet.custom) return true
  if (!draft.custom) return false
  return sheet.artists.some((artist) => artist.selected !== draft.picked.has(artist.key))
}

/**
 * The draft carried onto a changed lineup: an artist stays ticked when one of its entries (or the artist) was ticked.
 * An artist that is new to a customized selection starts unticked.
 */
export function draftOnNewLineup(previous: AttendanceSheet, draft: Draft, next: AttendanceSheet): Draft {
  if (!draft.custom) return { custom: false, picked: new Set(next.artists.map((artist) => artist.key)) }
  const kept = previous.artists.filter((artist) => draft.picked.has(artist.key))
  const entries = new Set(kept.flatMap((artist) => artist.entryIds))
  const keys = new Set(kept.map((artist) => artist.key))
  return { custom: true, picked: new Set(next.artists.filter((artist) => keys.has(artist.key) || artist.entryIds.some((id) => entries.has(id))).map((artist) => artist.key)) }
}

const requestBody = (sheet: AttendanceSheet, draft: Draft) => ({
  custom: draft.custom,
  entryIds: draft.custom ? sheet.artists.filter((artist) => draft.picked.has(artist.key)).flatMap((artist) => artist.entryIds) : [],
  lineupRevision: sheet.lineupRevision,
  stateVersion: sheet.stateVersion,
})

/** How the sheet reaches its routes. The UI Kit passes a synthetic stand-in. */
export type AttendanceRequest = (url: string, init?: RequestInit) => Promise<Response>
const overNetwork: AttendanceRequest = (url, init) => fetch(url, init)

type Problem = { kind: 'lineup' | 'attendance' } | { kind: 'failed'; message: string } | null

/**
 * "Artists Seen", in the action row of a past show the member marked Going, with the sheet it opens. The caller decides
 * eligibility for display; the server decides it for every save.
 */
export function ArtistsSeen({ showId, lineupRevision, needsReview = false, request = overNetwork, onSaved }: {
  showId: string
  lineupRevision?: number
  needsReview?: boolean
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
      <ActionButton type="button" onClick={() => setOpen(true)} aria-describedby={flagged ? reviewDescription : undefined}>
        <ListChecks aria-hidden="true" />Artists Seen
        {flagged && <TriangleAlert aria-hidden="true" className="!size-3.5 text-warning" />}
      </ActionButton>
      {flagged && <span id={reviewDescription} className="sr-only">Lineup changed. Review the artists you saw.</span>}
      {open && <AttendanceSheetDialog showId={showId} request={request} onClose={() => setOpen(false)} onReview={setReview} onSaved={onSaved} />}
    </>
  )
}

function AttendanceSheetDialog({ showId, request, onClose, onReview, onSaved }: {
  showId: string
  request: AttendanceRequest
  onClose: () => void
  onReview: (state: { revision: number; needed: boolean }) => void
  onSaved?: () => void
}) {
  const { showToast } = useToast()
  const [data, setData] = useState<{ sheet: AttendanceSheet; draft: Draft } | null>(null)
  const [loadFailed, setLoadFailed] = useState(false)
  const [query, setQuery] = useState('')
  const [saving, setSaving] = useState(false)
  const [problem, setProblem] = useState<Problem>(null)
  const [removals, setRemovals] = useState<BadgeReview | null>(null)
  const [discarding, setDiscarding] = useState(false)
  const busy = useRef(false)
  const saveButton = useRef<HTMLButtonElement>(null)

  const fetchSheet = useCallback(async (signal?: AbortSignal) => {
    const response = await request(`/api/shows/${showId}/attendance`, { cache: 'no-store', signal })
    if (!response.ok) throw new Error('load failed')
    const sheet = await response.json() as AttendanceSheet
    if (!signal?.aborted) onReview({ revision: sheet.lineupRevision, needed: sheet.eligible && sheet.artists.some((artist) => artist.isNew) })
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
  const editable = Boolean(sheet?.eligible) && !saving
  const searchable = (sheet?.artists.length ?? 0) > SEARCH_FROM
  const added = sheet?.artists.filter((artist) => artist.isNew).length ?? 0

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
      })
      if (!response.ok) return handleRefusal(response.status, await response.json().catch(() => ({})))
      setRemovals(null)
      onReview({ revision: sheet.lineupRevision, needed: false })
      showToast({ title: 'Attendance saved', type: 'success', duration: 3000 })
      onSaved?.()
      onClose()
    } catch {
      handleRefusal(0, {})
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
              <DialogTitle>Which artists did you see?</DialogTitle>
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
                    <p className="text-sm font-medium tabular-nums" role="status">{draft.picked.size} of {sheet.artists.length} selected</p>
                    <div className="flex gap-2">
                      <Button type="button" variant="outline" size="sm" disabled={!editable}
                        onClick={() => change({ custom: true, picked: new Set(sheet.artists.map((artist) => artist.key)) })}>
                        {searchable ? `Select all ${sheet.artists.length}` : 'Select all'}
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
                    {draft.custom ? 'Only the artists you select count.' : 'Every artist counts, including any added later.'}
                  </p>
                  {draft.custom && (
                    <Button type="button" variant="link" size="sm" className="px-0" disabled={!editable}
                      onClick={() => change({ custom: false, picked: new Set(sheet.artists.map((artist) => artist.key)) })}>
                      Reset to default
                    </Button>
                  )}
                </div>
                {draft.picked.size === 0 && <p className="text-sm text-muted-foreground">The show still counts as attended, with no artists.</p>}
              </>
            )}
          </div>

          <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain" data-slot="attendance-scroll">
            <div className="space-y-3 p-4 pb-1">
              <DialogDescription>
                Choose the artists you saw. Your selections update artist statistics, badges and cost-per-artist calculations without changing your show attendance.
              </DialogDescription>
              {sheet && !sheet.eligible && <Alert tone="info">Only a past show you marked Went can be customized.</Alert>}
              {added > 0 && (
                <Alert tone="warning">
                  {added === 1
                    ? '1 artist was added to this lineup after you made your selection. It is not selected.'
                    : `${added} artists were added to this lineup after you made your selection. They are not selected.`}
                </Alert>
              )}
            </div>

            {loadFailed && !data && (
              <div className="p-4"><ErrorState title="Could not load your attendance" onRetry={() => { setLoadFailed(false); void load() }} /></div>
            )}
            {!data && !loadFailed && (
              <div className="space-y-3 p-4" role="status" aria-label="Loading your attendance">
                {Array.from({ length: 6 }, (_, i) => <Skeleton key={i} className="h-8 w-full" />)}
              </div>
            )}

            {sheet && draft && <ArtistChecklist artists={sheet.artists} picked={draft.picked} query={query} disabled={!editable} onToggle={toggle} />}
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
                <Button type="button" variant="outline" size="sm" className="mt-2" disabled={!dirty || saving} onClick={() => void save(null)}>Try again</Button>
              </Alert>
            )}
            <div className="flex justify-end gap-2">
              <Button type="button" variant="outline" onClick={requestClose} disabled={saving}>Cancel</Button>
              <Button ref={saveButton} type="button" onClick={() => void save(null)} loading={saving} disabled={!editable || !dirty || problem?.kind === 'lineup' || problem?.kind === 'attendance'}>
                {saving ? 'Saving…' : 'Save'}
              </Button>
            </div>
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

/** The artists by billing. The whole row toggles; filtering hides rows and never changes what is ticked. */
export function ArtistChecklist({ artists, picked, query, disabled, onToggle }: {
  artists: AttendanceArtist[]
  picked: ReadonlySet<string>
  query: string
  disabled: boolean
  onToggle: (key: string) => void
}) {
  const shown = artists.filter((artist) => matchesSearch([artist.name, artist.note], query))
  if (shown.length === 0) {
    return <p className="p-6 text-center text-sm text-muted-foreground">No artist matches “{query}”. Your selection is unchanged.</p>
  }
  return (
    <div className="pb-2">
      {GROUPS.map(([billing, label]) => {
        const group = shown.filter((artist) => (artist.billing ?? null) === billing)
        if (group.length === 0) return null
        return (
          <fieldset key={label} className="min-w-0">
            <legend className="w-full px-4 pt-3 pb-1 text-[0.6875rem] font-label tracking-label text-muted-foreground uppercase">{label}</legend>
            {group.map((artist) => (
              <CheckboxField
                key={artist.key}
                className="mx-2 min-w-0 px-2 hover:bg-accent"
                checked={picked.has(artist.key)}
                disabled={disabled}
                onChange={() => onToggle(artist.key)}
                label={(
                  <span className="flex flex-wrap items-center gap-2 [overflow-wrap:anywhere]">
                    {artist.name}
                    {artist.isNew && <Badge variant="warning">New</Badge>}
                  </span>
                )}
                description={artist.note ?? undefined}
              />
            ))}
          </fieldset>
        )
      })}
    </div>
  )
}
