'use client'

import { useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import { formatDistanceToNowStrict, parseISO } from 'date-fns'
import { Ban, Disc3, Link2, MoreHorizontal, Play, RotateCcw, Unlink, UserRound } from 'lucide-react'
import { AdminRecordsLoading } from '@/components/AdminWorkspace'
import { AdminFilters } from '@/components/admin/AdminFilters'
import { AppleMusicIcon } from '@/components/AppleMusicIcon'
import { ReleaseAppleMusicDialog, UnlinkReleaseDialog, readReleaseAppleMusic } from '@/components/releases/ReleaseAppleMusicDialog'
import { SpotifyIcon } from '@/components/SpotifyIcon'
import { Alert } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button, IconButton } from '@/components/ui/button'
import { ChipGroup, FilterChip } from '@/components/ui/chip'
import { ConfirmDialog } from '@/components/ui/confirm-dialog'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { IdentityList, IdentityRow, IdentityThumb } from '@/components/ui/identity-row'
import { ProgressBar } from '@/components/ui/progress'
import { SearchField } from '@/components/ui/search-field'
import { NativeSelect } from '@/components/ui/select'
import { EmptyState, ErrorState } from '@/components/ui/state-panel'
import { useToast } from '@/components/ui/toast'
import { appleFailureMessage } from '@/lib/apple-music'
import { isAppleMusicReleaseUrl } from '@/lib/apple-music-release'
import { artistPath, isTrustedArtworkUrl } from '@/lib/entities'
import {
  FILTER_LABEL, RELEASE_SORTS, RELEASE_STATUS_FILTERS, SORT_LABEL, STATUS_LABEL, STOP_LABEL, estimateBackfill, matchingAttention, matchingScheduler, releaseTypeLabel, schedulerLine,
  type MatchingStatus, type ReleaseCounts, type ReleaseDirectory, type ReleaseDirectoryRow, type ReleaseSort, type ReleaseStatusFilter,
} from '@/lib/release-apple-music'
import { safeDate } from '@/components/releases/ReleaseCatalogTab'
import { failureText } from '@/lib/failure-text'
import { useReturnedScroll, useReturnMemory } from '@/lib/navigation-history'
import { useRememberedIn } from '@/lib/page-memory'
import './release-management.css'
import '@/components/settings/admin-directory.css'

// MAINT-21: the Apple Music tab of Release Management, the Apple Music association workflows and the automatic
// matching panel.

type Load = { phase: 'loading' } | { phase: 'error' } | { phase: 'ready'; data: ReleaseDirectory }

const STATUS_TONE: Record<ReleaseDirectoryRow['status'], 'success' | 'info' | 'outline' | 'warning' | 'neutral'> = {
  automatic: 'success', manual: 'success', disabled: 'neutral', failed: 'warning', unmatched: 'outline', not_searched: 'outline',
}

export function AppleMusicDirectory({ onChanged }: { onChanged: () => void }) {
  const { showToast } = useToast()
  const [load, setLoad] = useState<Load>({ phase: 'loading' })
  const [attempt, setAttempt] = useState(0)
  const memory = useReturnMemory('admin:releases:apple-music')
  useReturnedScroll(memory, load.phase === 'ready')
  const [query, setQuery] = useRememberedIn(memory, 'query', '')
  const [search, setSearch] = useState(query)
  const [status, setStatus] = useRememberedIn<ReleaseStatusFilter>(memory, 'status', 'all')
  const [sort, setSort] = useRememberedIn<ReleaseSort>(memory, 'sort', 'newest')
  const [more, setMore] = useState(false)
  const [editing, setEditing] = useState<ReleaseDirectoryRow | null>(null)
  const [unlinking, setUnlinking] = useState<ReleaseDirectoryRow | null>(null)
  const [busyId, setBusyId] = useState<string | null>(null)
  const [actionError, setActionError] = useState('')
  const [unlinkError, setUnlinkError] = useState('')
  const [matchingKey, setMatchingKey] = useState(0)

  // The search waits for a pause in typing, then asks the server (filtering, sorting and paging happen in the database).
  useEffect(() => {
    const timer = setTimeout(() => setQuery(search.trim()), 300)
    return () => clearTimeout(timer)
  }, [search, setQuery])

  const url = useCallback((offset: number) => {
    const params = new URLSearchParams({ status, sort, offset: String(offset), limit: String(50) })
    if (query) params.set('search', query)
    return `/api/releases/apple-music?${params}`
  }, [query, status, sort])

  useEffect(() => {
    const controller = new AbortController()
    fetch(url(0), { cache: 'no-store', signal: controller.signal })
      .then(async (response) => {
        const data = await response.json().catch(() => null) as ReleaseDirectory | null
        if (!response.ok || !data?.releases) throw new Error('load')
        setLoad({ phase: 'ready', data })
      })
      .catch(() => { if (!controller.signal.aborted) setLoad({ phase: 'error' }) })
    return () => controller.abort()
  }, [url, attempt])

  const loadMore = async () => {
    if (load.phase !== 'ready') return
    setMore(true)
    try {
      const response = await fetch(url(load.data.releases.length), { cache: 'no-store' })
      const data = await response.json().catch(() => null) as ReleaseDirectory | null
      if (!response.ok || !data?.releases) throw new Error('load')
      setLoad((current) => current.phase === 'ready'
        ? { phase: 'ready', data: { ...data, releases: [...current.data.releases, ...data.releases.filter((row) => !current.data.releases.some((r) => r.id === row.id))] } }
        : current)
    } catch {
      setActionError('Could not load more releases. Check your connection and try again.')
    } finally {
      setMore(false)
    }
  }

  // After a change, read the one row back from the server (status and counts are derived there) and refresh the panel.
  const refreshRow = async (id: string) => {
    try {
      const { release, counts } = await readReleaseAppleMusic(id)
      if (counts) {
        setLoad((current) => current.phase === 'ready'
          ? { phase: 'ready', data: { ...current.data, counts, releases: current.data.releases.map((r) => (r.id === id ? release : r)) } }
          : current)
      }
    } catch { /* the next load shows the change */ }
    setMatchingKey((key) => key + 1)
    onChanged()
  }

  const post = async (row: ReleaseDirectoryRow, body: Record<string, unknown>) => {
    const response = await fetch(`/api/releases/${row.id}/apple-music`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
    const data = await response.json().catch(() => ({})) as { error?: string; retry_after?: number }
    if (!response.ok) throw new Error(response.status === 429 ? appleFailureMessage('rate-limited', data.retry_after ?? 0) : data.error || 'Could not update the release.')
  }

  const setSearching = async (row: ReleaseDirectoryRow, disabled: boolean) => {
    setBusyId(row.id)
    setActionError('')
    try {
      await post(row, { search_disabled: disabled })
      await refreshRow(row.id)
      showToast({
        title: disabled ? 'Automatic search off' : 'Automatic search on',
        description: disabled ? `“${row.name}” will not be searched automatically.` : `“${row.name}” will be searched at the next run.`,
        type: 'success', duration: 4000,
      })
    } catch (error) {
      setActionError(`${row.name}: ${failureText(error, 'Could not update the release.')}`)
    } finally {
      setBusyId(null)
    }
  }

  const unlink = async (searches: 'allow' | 'disable') => {
    if (!unlinking) return
    setBusyId(unlinking.id)
    setUnlinkError('')
    try {
      await post(unlinking, { unlink: true, searches, expected_apple_music_id: unlinking.apple_music_id })
      await refreshRow(unlinking.id)
      showToast({
        title: 'Apple Music link removed',
        description: searches === 'disable' ? `“${unlinking.name}” will not be searched automatically.` : `“${unlinking.name}” will be searched again automatically.`,
        type: 'success', duration: 5000,
      })
      setUnlinking(null)
    } catch (error) {
      setUnlinkError(failureText(error, 'Could not remove the link.'))
    } finally {
      setBusyId(null)
    }
  }

  const changeStatus = (next: ReleaseStatusFilter) => { setStatus(next); setLoad({ phase: 'loading' }) }
  const clear = () => { setSearch(''); setQuery(''); setStatus('all') }

  return (
    <div className="admin-directory-page">
      <MatchingPanel refresh={matchingKey} counts={load.phase === 'ready' ? load.data.counts : null} onRan={() => { setAttempt((n) => n + 1); onChanged() }} />
      <div className="admin-toolbar">
        <SearchField label="Search releases" placeholder="Release title or artist" value={search} maxLength={100} onValueChange={setSearch} />
        <NativeSelect aria-label="Sort releases" value={sort} onChange={(event) => setSort(event.target.value as ReleaseSort)}>
          {RELEASE_SORTS.map((value) => <option key={value} value={value}>{SORT_LABEL[value]}</option>)}
        </NativeSelect>
        <AdminFilters active={status === 'all' ? 0 : 1}>
          <ChipGroup label="Filter releases by Apple Music status">
            {RELEASE_STATUS_FILTERS.map((filter) => (
              <FilterChip key={filter} selected={status === filter} onClick={() => changeStatus(filter)}
                count={load.phase === 'ready' ? countFor(load.data.counts, filter) : undefined}>{FILTER_LABEL[filter]}</FilterChip>
            ))}
          </ChipGroup>
        </AdminFilters>
      </div>
      {actionError && <Alert tone="danger">{actionError}</Alert>}

      {load.phase === 'loading' ? <AdminRecordsLoading label="Loading releases" />
        : load.phase === 'error' ? <ErrorState title="Could not load releases" description="Check your connection and try again." onRetry={() => { setLoad({ phase: 'loading' }); setAttempt(attempt + 1) }} />
        : load.data.counts.all === 0 ? <EmptyState icon={Disc3} title="No releases yet" description="Releases appear here once tracked artists release music on Spotify." />
        : load.data.releases.length === 0 ? (
          <EmptyState plain icon={Disc3} title="No releases match" description="Try a different search or filter." actionLabel="Clear search and filter" onAction={clear} />
        ) : (
          <>
            <p className="admin-directory-count" role="status">
              {load.data.total === load.data.counts.all ? `${load.data.total} ${load.data.total === 1 ? 'release' : 'releases'}` : `${load.data.total} of ${load.data.counts.all} releases`}
            </p>
            <IdentityList className="admin-directory">
              {load.data.releases.map((row) => (
                <ReleaseRow key={row.id} row={row} busy={busyId === row.id} onApple={() => setEditing(row)}
                  onSearching={(disabled) => void setSearching(row, disabled)} onUnlink={() => { setUnlinkError(''); setUnlinking(row) }} />
              ))}
            </IdentityList>
            {load.data.total > load.data.releases.length && (
              <Button variant="outline" className="justify-self-center" loading={more} onClick={() => void loadMore()}>
                Show more ({load.data.total - load.data.releases.length} remaining)
              </Button>
            )}
          </>
        )}

      {editing && (
        <ReleaseAppleMusicDialog open onOpenChange={(open) => { if (!open) setEditing(null) }} release={editing}
          onDone={(message) => {
            void refreshRow(editing.id)
            showToast({ title: 'Release updated', description: message, type: 'success', duration: 6000 })
          }} />
      )}
      <UnlinkReleaseDialog key={unlinking?.id ?? 'none'} release={unlinking} busy={Boolean(unlinking) && busyId === unlinking?.id} error={unlinkError}
        onCancel={() => setUnlinking(null)} onConfirm={(searches) => void unlink(searches)} />
    </div>
  )
}

function countFor(counts: ReleaseCounts, filter: ReleaseStatusFilter): number {
  return filter === 'all' ? counts.all : counts[filter]
}

function ReleaseRow({ row, busy, onApple, onSearching, onUnlink }: {
  row: ReleaseDirectoryRow
  busy: boolean
  onApple: () => void
  onSearching: (disabled: boolean) => void
  onUnlink: () => void
}) {
  const art = row.image_url && isTrustedArtworkUrl(row.image_url) ? row.image_url : null
  const linked = Boolean(row.apple_music_id)
  const date = safeDate(row.release_date)
  const searched = row.searched_at ? `Searched ${formatDistanceToNowStrict(parseISO(row.searched_at), { addSuffix: true })}` : null
  return (
    <IdentityRow
      thumb={<IdentityThumb src={art} kind="release" size={44} />}
      title={<span className="release-row-title">{row.name}</span>}
      meta={(
        <>
          <span>{row.credits || row.artist_name || 'Unknown artist'} · {releaseTypeLabel(row.release_type)}{date ? ` · ${date}` : ''}</span>
          <span className="release-row-flags">
            <Badge variant={STATUS_TONE[row.status]}>{STATUS_LABEL[row.status]}</Badge>
            {linked && row.search_disabled && <Badge variant="neutral">Don&apos;t search</Badge>}
            {linked && row.apple_music_kind === 'song' && <Badge variant="outline">Song link</Badge>}
            {searched && <span className="release-row-searched">{searched}</span>}
          </span>
        </>
      )}
      actions={(
        <>
          {/* FT-0363: the same wording and logo as an artist's profiles: the logo opens the link, the button manages it. */}
          {linked && isAppleMusicReleaseUrl(row.apple_music_url) && (
            <IconButton asChild variant="outline" className="admin-quick" label={`Open ${row.name} on Apple Music`}>
              <a href={row.apple_music_url} target="_blank" rel="noopener noreferrer" title="Open on Apple Music"><AppleMusicIcon /></a>
            </IconButton>
          )}
          <Button variant="outline" className="admin-quick" onClick={onApple} disabled={busy} aria-label={`${linked ? 'Change' : 'Add'} the Apple Music link for ${row.name}`}>
            <Link2 aria-hidden="true" />{linked ? 'Change' : 'Link'}
          </Button>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <IconButton type="button" label={`More actions for ${row.name}`} variant="outline" disabled={busy}>
                <MoreHorizontal aria-hidden="true" />
              </IconButton>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              {linked && isAppleMusicReleaseUrl(row.apple_music_url) && (
                <DropdownMenuItem asChild><a href={row.apple_music_url} target="_blank" rel="noopener noreferrer"><AppleMusicIcon />Open on Apple Music</a></DropdownMenuItem>
              )}
              {row.spotify_url && (
                <DropdownMenuItem asChild><a href={row.spotify_url} target="_blank" rel="noopener noreferrer"><SpotifyIcon />Open on Spotify</a></DropdownMenuItem>
              )}
              {row.artist_id && (
                <DropdownMenuItem asChild><Link href={artistPath({ id: row.artist_id, slug: row.artist_slug })}><UserRound aria-hidden="true" />Open artist</Link></DropdownMenuItem>
              )}
              <DropdownMenuItem onSelect={onApple}><Link2 aria-hidden="true" />{linked ? 'Change Apple Music link' : 'Add Apple Music link'}</DropdownMenuItem>
              {linked && <DropdownMenuItem variant="destructive" onSelect={onUnlink}><Unlink aria-hidden="true" />Remove Apple Music link</DropdownMenuItem>}
              {!linked && (row.search_disabled
                ? <DropdownMenuItem onSelect={() => onSearching(false)}><RotateCcw aria-hidden="true" />Search automatically again</DropdownMenuItem>
                : <DropdownMenuItem onSelect={() => onSearching(true)}><Ban aria-hidden="true" />Don&apos;t search automatically</DropdownMenuItem>)}
              {linked && row.search_disabled && (
                <DropdownMenuItem onSelect={() => onSearching(false)}><RotateCcw aria-hidden="true" />Allow automatic search if unlinked</DropdownMenuItem>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
        </>
      )}
    />
  )
}

// ---- Automatic matching and the initial search (21C, 21F) -------------------------------------------------------------------

type PanelLoad = { phase: 'loading' } | { phase: 'error' } | { phase: 'ready'; status: MatchingStatus }

function MatchingPanel({ counts, refresh, onRan }: { counts: ReleaseCounts | null; refresh: number; onRan: () => void }) {
  const { showToast } = useToast()
  const [load, setLoad] = useState<PanelLoad>({ phase: 'loading' })
  const [busy, setBusy] = useState<'switch' | 'run' | 'retry' | null>(null)
  const [error, setError] = useState('')
  const [confirmOff, setConfirmOff] = useState(false)
  const [tick, setTick] = useState(0)
  const read = () => setTick((n) => n + 1)

  // Read on opening, after every change here or in the list, and every 15 seconds while the page is visible (the
  // scheduler works in the background, so the figures move on their own).
  useEffect(() => {
    const controller = new AbortController()
    fetch('/api/releases/apple-music/matching', { cache: 'no-store', signal: controller.signal })
      .then(async (response) => {
        const data = await response.json().catch(() => null) as MatchingStatus | null
        if (!response.ok || !data?.counts) throw new Error('load')
        setLoad({ phase: 'ready', status: data })
      })
      .catch(() => { if (!controller.signal.aborted) setLoad((current) => (current.phase === 'ready' ? current : { phase: 'error' })) })
    return () => controller.abort()
  }, [tick, refresh])
  useEffect(() => {
    const timer = setInterval(() => { if (document.visibilityState === 'visible') setTick((n) => n + 1) }, 15_000)
    return () => clearInterval(timer)
  }, [])

  const send = async (kind: 'switch' | 'run' | 'retry', init: RequestInit) => {
    setBusy(kind)
    setError('')
    try {
      const response = await fetch('/api/releases/apple-music/matching', { ...init, headers: { 'Content-Type': 'application/json' } })
      const data = await response.json().catch(() => ({})) as Record<string, unknown>
      if (!response.ok) throw new Error(typeof data.error === 'string' ? data.error : 'Something went wrong. Try again.')
      return data
    } catch (caught) {
      setError(failureText(caught, 'Something went wrong. Try again.'))
      return null
    } finally {
      setBusy(null)
      setConfirmOff(false)
    }
  }

  const toggle = async (enabled: boolean) => {
    const data = await send('switch', { method: 'PATCH', body: JSON.stringify({ enabled }) })
    if (!data) return
    read()
    showToast({ title: enabled ? 'Automatic matching on' : 'Automatic matching off', description: enabled
      ? matchingScheduler(status, now) === 'calling' ? 'Releases are searched in small batches on the schedule.' : 'Releases are searched once the scheduler calls. Until then, run a batch by hand.'
      : 'No further automatic searches. Links already made are kept.', type: 'success', duration: 5000 })
  }
  const runNow = async () => {
    const data = await send('run', { method: 'POST', body: JSON.stringify({ action: 'run' }) })
    if (!data) return
    read()
    onRan()
    if (data.status === 'busy') showToast({ title: 'A batch is already running', description: 'Try again when it finishes.', type: 'info', duration: 4000 })
    else showToast({ title: 'Batch finished', description: runSentence(data), type: 'success', duration: 6000 })
  }
  const retry = async () => {
    const data = await send('retry', { method: 'POST', body: JSON.stringify({ action: 'retry_failed' }) })
    if (!data) return
    read()
    onRan()
    const n = typeof data.retried === 'number' ? data.retried : 0
    showToast({ title: n ? 'Failed searches queued' : 'Nothing to retry', description: n ? `${n} ${n === 1 ? 'release is' : 'releases are'} due at the next run.` : 'No failed search is waiting.', type: 'success', duration: 4000 })
  }

  if (load.phase === 'loading') return <section className="release-matching" aria-label="Automatic Apple Music matching"><p className="release-matching-fine">Loading automatic matching…</p></section>
  if (load.phase === 'error') {
    return (
      <section className="release-matching" aria-label="Automatic Apple Music matching">
        <p className="release-matching-fine">Automatic matching status could not be read.</p>
        <Button variant="outline" onClick={() => { setLoad({ phase: 'loading' }); read() }}>Try again</Button>
      </section>
    )
  }
  const { status } = load
  const c = counts ?? status.counts
  const searchedOnce = c.all - c.not_searched
  const last = status.runs[0]
  const estimate = status.enabled ? estimateBackfill(c.due) : null
  // MIG-083: whether the scheduler is really calling, so "On" is never read as "running" when nothing calls the worker.
  const now = new Date().toISOString()
  const scheduler = matchingScheduler(status, now)
  const attention = matchingAttention(status, now)
  return (
    <section className="release-matching" aria-labelledby="release-matching-title">
      <div className="release-matching-head">
        <h2 id="release-matching-title" className="release-matching-title"><AppleMusicIcon />Automatic Apple Music matching</h2>
        <Badge variant={status.enabled ? 'success' : 'outline'}>{status.enabled ? 'On' : 'Off'}</Badge>
        {status.running && <Badge variant="info">Running</Badge>}
      </div>
      <p className="release-matching-fine">
        {status.enabled
          ? scheduler === 'never' || scheduler === 'silent'
            ? 'On, but nothing is searched until the scheduler calls in. Unlinked releases are then searched on the server in small batches and checked again every day until they are linked or set to "Don\'t search".'
            : 'Unlinked releases are searched on the server in small batches and checked again every day until they are linked or set to "Don\'t search". You can close this page.'
          : 'Off: nothing is searched automatically. Turn it on to search every unlinked release in small batches on the server, then once a day for anything still unmatched.'}
      </p>
      {attention.map(({ text, tone }) => <Alert key={text} tone={tone}>{text}</Alert>)}
      {scheduler !== 'unrecorded' && (
        <p className="release-matching-fine">
          Scheduler: {schedulerLine(status, now, (iso) => formatDistanceToNowStrict(parseISO(iso), { addSuffix: true })).toLowerCase()}.
        </p>
      )}
      <dl className="release-matching-figures">
        <div><dt>Linked</dt><dd>{c.linked} of {c.all}</dd></div>
        <div><dt>Automatic</dt><dd>{c.automatic}</dd></div>
        <div><dt>Manual</dt><dd>{c.manual}</dd></div>
        <div><dt>Not searched yet</dt><dd>{c.not_searched}</dd></div>
        <div><dt>No match yet</dt><dd>{c.unmatched}</dd></div>
        <div><dt>Failed</dt><dd>{c.failed}</dd></div>
        <div><dt>Don&apos;t search</dt><dd>{c.disabled}</dd></div>
      </dl>
      {c.all > 0 && (
        <div className="release-matching-progress">
          <ProgressBar value={searchedOnce} max={c.all} label="Releases searched at least once" size="sm" />
          <p className="release-matching-fine">
            Initial search: {searchedOnce} of {c.all} releases searched at least once.
            {c.due > 0 ? ` ${c.due} ${c.due === 1 ? 'is' : 'are'} due now${estimate ? `, ${estimate} at the scheduled pace` : ''}.` : ' Nothing is due now.'}
          </p>
        </div>
      )}
      {last && (
        <p className="release-matching-fine">
          Last run {formatDistanceToNowStrict(parseISO(last.started_at), { addSuffix: true })} ({last.trigger === 'administrator' ? 'started here' : 'scheduled'}): {runSentence(last)}
          {last.stop_reason && last.stop_reason !== 'done' ? ` ${STOP_LABEL[last.stop_reason]}.` : ''}
        </p>
      )}
      <div className="release-matching-actions">
        {status.enabled
          ? <Button variant="outline" onClick={() => setConfirmOff(true)} disabled={busy !== null}>Turn off</Button>
          : <Button onClick={() => void toggle(true)} loading={busy === 'switch'} disabled={busy !== null}>Turn on automatic matching</Button>}
        <Button variant="outline" onClick={() => void runNow()} loading={busy === 'run'} disabled={busy !== null || status.running || c.due === 0}>
          <Play aria-hidden="true" />Run a batch now
        </Button>
        {c.failed > 0 && (
          <Button variant="outline" onClick={() => void retry()} loading={busy === 'retry'} disabled={busy !== null}>
            <RotateCcw aria-hidden="true" />Retry failed searches
          </Button>
        )}
        <Button variant="ghost" asChild>
          <Link href="/profile/settings/admin/integrations">Operational overview</Link>
        </Button>
      </div>
      {error && <Alert tone="danger">{error}</Alert>}
      <ConfirmDialog open={confirmOff} onOpenChange={setConfirmOff} title="Turn off automatic matching?"
        description="No further releases are searched automatically; a batch already running finishes its current release. Links already made, manual links and Don't search choices are kept. You can still link releases by hand and run a batch here."
        confirmLabel="Turn off" loadingLabel="Turning off…" loading={busy === 'switch'} error={error}
        onConfirm={() => void toggle(false)} />
    </section>
  )
}

function runSentence(run: Record<string, unknown> | MatchingStatus['runs'][number]): string {
  const n = (key: string) => (typeof (run as Record<string, unknown>)[key] === 'number' ? (run as Record<string, number>)[key] : 0)
  const searched = n('linked') + n('unmatched') + n('ambiguous') + n('failed')
  if (searched === 0) return 'nothing was searched.'
  const parts = [`${n('linked')} linked`, `${n('unmatched') + n('ambiguous')} without a match`]
  if (n('failed')) parts.push(`${n('failed')} failed`)
  return `${searched} searched: ${parts.join(', ')}.`
}
