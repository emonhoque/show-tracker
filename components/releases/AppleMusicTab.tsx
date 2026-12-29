'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import Link from '@/components/PressLink'
import { formatDistanceToNowStrict, parseISO } from 'date-fns'
import { Ban, Disc3, Link2, MoreHorizontal, RotateCcw, Unlink, UserRound } from 'lucide-react'
import { AdminRecordsLoading } from '@/components/AdminWorkspace'
import { AdminFilters } from '@/components/admin/AdminFilters'
import { AppleMusicIcon } from '@/components/AppleMusicIcon'
import { CorrectionWorkCard } from '@/components/corrections/ReportCorrection'
import { useCorrectionWork } from '@/components/corrections/useCorrectionWork'
import { MatchingSummary } from '@/components/releases/MatchingSummary'
import { ReleaseAppleMusicDialog, UnlinkReleaseDialog, readReleaseAppleMusic } from '@/components/releases/ReleaseAppleMusicDialog'
import { SpotifyIcon } from '@/components/SpotifyIcon'
import { Alert } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button, IconButton } from '@/components/ui/button'
import { ChipGroup, FilterChip } from '@/components/ui/chip'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { IdentityList, IdentityRow, IdentityThumb } from '@/components/ui/identity-row'
import { SearchField } from '@/components/ui/search-field'
import { NativeSelect } from '@/components/ui/select'
import { EmptyState, ErrorState } from '@/components/ui/state-panel'
import { useToast } from '@/components/ui/toast'
import { appleFailureMessage } from '@/lib/apple-music'
import { isAppleMusicReleaseUrl } from '@/lib/apple-music-release'
import { artistPath, isTrustedArtworkUrl } from '@/lib/entities'
import {
  FILTER_LABEL, RELEASE_SORTS, RELEASE_STATUS_FILTERS, SORT_LABEL, STATUS_LABEL, releaseTypeLabel,
  type ReleaseCounts, type ReleaseDirectory, type ReleaseDirectoryRow, type ReleaseSort, type ReleaseStatusFilter,
} from '@/lib/release-apple-music'
import { safeDate } from '@/components/releases/ReleaseCatalogTab'
import { failureText } from '@/lib/failure-text'
import { useAdminStatus } from '@/lib/hooks/use-admin-status'
import { useReturnedScroll, useReturnMemory } from '@/lib/navigation-history'
import { useRememberedIn } from '@/lib/page-memory'
import './release-management.css'
import '@/components/settings/admin-directory.css'

// MAINT-21: the Apple Music tab of Release Management: the Apple Music association workflows, with a line on the automatic
// matching above them (its controls are on Integrations & Jobs).

type Load = { phase: 'loading' } | { phase: 'error' } | { phase: 'ready'; data: ReleaseDirectory }

const STATUS_TONE: Record<ReleaseDirectoryRow['status'], 'success' | 'info' | 'outline' | 'warning' | 'neutral'> = {
  automatic: 'success', manual: 'success', disabled: 'neutral', failed: 'warning', unmatched: 'outline', not_searched: 'outline',
}

/** The state an address asks for (?tab=apple-music&status=linked). */
export const initialAppleStatus = (params: URLSearchParams): ReleaseStatusFilter => RELEASE_STATUS_FILTERS.find((status) => status === params.get('status')) ?? 'all'

export function AppleMusicDirectory({ initialStatus = 'all', onChanged }: { initialStatus?: ReleaseStatusFilter; onChanged: () => void }) {
  const { showToast } = useToast()
  // Automatic matching is for full administrators; whoever only manages releases gets the list.
  const administrator = useAdminStatus().profile?.is_admin === true
  const [load, setLoad] = useState<Load>({ phase: 'loading' })
  const [attempt, setAttempt] = useState(0)
  const memory = useReturnMemory('admin:releases:apple-music')
  useReturnedScroll(memory, load.phase === 'ready')
  const [query, setQuery] = useRememberedIn(memory, 'query', '')
  const [search, setSearch] = useState(query)
  const [status, setStatus] = useRememberedIn<ReleaseStatusFilter>(memory, 'status', initialStatus)
  const [sort, setSort] = useRememberedIn<ReleaseSort>(memory, 'sort', 'newest')
  const [more, setMore] = useState(false)
  const [editing, setEditing] = useState<{ row: ReleaseDirectoryRow; proposed?: string | null } | null>(null)
  const [unlinking, setUnlinking] = useState<ReleaseDirectoryRow | null>(null)
  const [busyId, setBusyId] = useState<string | null>(null)
  const [actionError, setActionError] = useState('')
  const [unlinkError, setUnlinkError] = useState('')
  const [matchingKey, setMatchingKey] = useState(0)

  useEffect(() => {
    const url = new URL(window.location.href)
    if (status === 'all') url.searchParams.delete('status')
    else url.searchParams.set('status', status)
    window.history.replaceState(window.history.state, '', `${url.pathname}${url.search}`)
  }, [status])

  // Opened from a correction: its window once, with the link the member proposed.
  const work = useCorrectionWork()
  const asked = work.correction
  const askedId = asked?.record?.id, proposed = asked?.proposed?.value
  const openAsked = useCallback(async () => {
    if (!askedId) return
    try { setEditing({ row: (await readReleaseAppleMusic(askedId)).release, proposed }) } catch (error) { setActionError(failureText(error, 'Could not load this release.')) }
  }, [askedId, proposed])
  const opened = useRef(false)
  useEffect(() => {
    if (opened.current || work.state !== 'open' || !askedId) return
    opened.current = true
    void openAsked()
  }, [work.state, askedId, openAsked])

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
      <CorrectionWorkCard work={work} automatic={Boolean(proposed)}>
        {askedId && <Button type="button" variant="outline" onClick={() => void openAsked()}>Open the window</Button>}
      </CorrectionWorkCard>
      {administrator && <MatchingSummary refresh={matchingKey} counts={load.phase === 'ready' ? load.data.counts : null} onRan={() => { setAttempt((n) => n + 1); onChanged() }} />}
      <div className="admin-toolbar">
        <SearchField label="Search releases" placeholder="Release title or artist" value={search} maxLength={100} onValueChange={setSearch} />
        <NativeSelect aria-label="Sort releases" value={sort} onChange={(event) => setSort(event.target.value as ReleaseSort)}>
          {RELEASE_SORTS.map((value) => <option key={value} value={value}>{SORT_LABEL[value]}</option>)}
        </NativeSelect>
        <AdminFilters active={status === 'all' ? [] : [{ key: status, label: FILTER_LABEL[status], clear: () => changeStatus('all') }]}>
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
                <ReleaseRow key={row.id} row={row} busy={busyId === row.id} onApple={() => setEditing({ row })}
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
        <ReleaseAppleMusicDialog open onOpenChange={(open) => { if (!open) setEditing(null) }} release={editing.row} proposed={editing.proposed}
          onDone={(message) => {
            void refreshRow(editing.row.id)
            showToast({ title: 'Release updated', description: message, type: 'success', duration: 6000 })
            void work.saved()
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
