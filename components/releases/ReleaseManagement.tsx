'use client'

import { useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import { format, formatDistanceToNowStrict, parseISO } from 'date-fns'
import {
  AlertTriangle, Ban, CheckCircle2, Disc3, ExternalLink, Info, MoreHorizontal, Play, RotateCcw, Search, Unlink, UserRound,
} from 'lucide-react'
import { AdminRecordsLoading, AdminWorkspaceLayout } from '@/components/AdminWorkspace'
import { AppleMusicIcon } from '@/components/AppleMusicIcon'
import { DirectoryPager } from '@/components/admin/EntitySearchFilter'
import { ReleaseAppleMusicDialog, UnlinkReleaseDialog } from '@/components/releases/ReleaseAppleMusicDialog'
import { SpotifyIcon } from '@/components/SpotifyIcon'
import { Alert } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button, IconButton } from '@/components/ui/button'
import { ChipGroup, FilterChip } from '@/components/ui/chip'
import { ConfirmDialog } from '@/components/ui/confirm-dialog'
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { IdentityList, IdentityRow, IdentityThumb } from '@/components/ui/identity-row'
import { ProgressBar } from '@/components/ui/progress'
import { SearchField } from '@/components/ui/search-field'
import { NativeSelect } from '@/components/ui/select'
import { EmptyState, ErrorState } from '@/components/ui/state-panel'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { useToast } from '@/components/ui/toast'
import { formatAdminTimestamp } from '@/lib/admin-time'
import { appleFailureMessage } from '@/lib/apple-music'
import { appleReleaseLinkMatches, isAppleMusicReleaseUrl } from '@/lib/apple-music-release'
import { artistPath, isSpotifyArtistUrl, isTrustedArtworkUrl, spotifyArtistPath } from '@/lib/entities'
import {
  FILTER_LABEL, RELEASE_SORTS, RELEASE_STATUS_FILTERS, SORT_LABEL, STATUS_LABEL, STOP_LABEL, estimateBackfill, releaseTypeLabel,
  type MatchingStatus, type ReleaseCounts, type ReleaseDirectory, type ReleaseDirectoryRow, type ReleaseSort, type ReleaseStatusFilter,
} from '@/lib/release-apple-music'
import {
  RELEASE_CATALOG_SORTS, RELEASE_CATALOG_SORT_LABELS, RELEASE_CATALOG_TYPES, RELEASE_CATALOG_TYPE_LABELS,
  RELEASE_DIRECTORY_PAGE_SIZE, RELEASE_INCONSISTENCY_DESCRIPTIONS, RELEASE_INCONSISTENCY_LABELS, isSpotifyAlbumUrl,
  type ReleaseCatalogPage, type ReleaseCatalogRow, type ReleaseCatalogSort, type ReleaseCatalogType,
} from '@/lib/release-directory'
import './release-management.css'
import '@/components/settings/admin-directory.css'

// MAINT-22 (AC-04): generalized Release Management. Default view is the tracked release catalog (Spotify remains the
// authoritative source for discovery, artwork and metadata). Dedicated tabs expose Spotify tracking/metadata visibility
// and full MAINT-21 Apple Music association workflows without duplicating state or hiding unlinked releases.

type ReleaseTab = 'catalog' | 'spotify' | 'apple-music'
const RELEASE_TABS: readonly ReleaseTab[] = ['catalog', 'spotify', 'apple-music']

function initialTab(): ReleaseTab {
  if (typeof window === 'undefined') return 'catalog'
  const raw = new URLSearchParams(window.location.search).get('tab')
  return RELEASE_TABS.includes(raw as ReleaseTab) ? (raw as ReleaseTab) : 'catalog'
}

function initialCatalogParams() {
  if (typeof window === 'undefined') {
    return { q: '', type: 'all' as ReleaseCatalogType, year: '', artistId: '', issuesOnly: false }
  }
  const params = new URLSearchParams(window.location.search)
  const rawType = params.get('type')
  const rawYear = params.get('year') ?? ''
  const rawArtist = params.get('artist') ?? ''
  return {
    q: params.get('search') ?? '',
    type: RELEASE_CATALOG_TYPES.includes(rawType as ReleaseCatalogType) ? (rawType as ReleaseCatalogType) : 'all',
    year: /^\d{4}$/.test(rawYear) ? rawYear : '',
    artistId: /^[0-9a-f-]{36}$/i.test(rawArtist) ? rawArtist : '',
    issuesOnly: params.get('issues') === 'only',
  }
}

export default function ReleaseManagement() {
  const [tab, setTab] = useState<ReleaseTab>(initialTab)
  const [seed] = useState(initialCatalogParams)
  const [catalogArtistId, setCatalogArtistId] = useState(seed.artistId)
  const [catalogRefresh, setCatalogRefresh] = useState(0)

  useEffect(() => {
    const url = new URL(window.location.href)
    if (tab === 'catalog') url.searchParams.delete('tab')
    else url.searchParams.set('tab', tab)
    window.history.replaceState(window.history.state, '', `${url.pathname}${url.search}`)
  }, [tab])

  const openArtistInCatalog = (artistId: string) => {
    setCatalogArtistId(artistId)
    setTab('catalog')
  }

  return (
    <AdminWorkspaceLayout section="release-management" title="Release Management" description="Every tracked release in Show Tracker: browse the catalog, inspect Spotify tracking and metadata, and manage Apple Music links.">
      <Tabs value={tab} onValueChange={(next) => setTab(next as ReleaseTab)} className="release-tabs">
        <TabsList aria-label="Release management views" className="shrink-0">
          <TabsTrigger value="catalog">Catalog</TabsTrigger>
          <TabsTrigger value="spotify">Spotify</TabsTrigger>
          <TabsTrigger value="apple-music">Apple Music</TabsTrigger>
        </TabsList>

        <TabsContent value="catalog">
          <CatalogDirectory
            initial={seed}
            artistId={catalogArtistId}
            onArtistIdChange={setCatalogArtistId}
            externalRefresh={catalogRefresh}
            onAppleChanged={() => setCatalogRefresh((n) => n + 1)}
          />
        </TabsContent>

        <TabsContent value="spotify">
          <SpotifyVisibilityTab onViewArtistReleases={openArtistInCatalog} externalRefresh={catalogRefresh} />
        </TabsContent>

        <TabsContent value="apple-music">
          <AppleMusicDirectory onChanged={() => setCatalogRefresh((n) => n + 1)} />
        </TabsContent>
      </Tabs>
    </AdminWorkspaceLayout>
  )
}

// ---- Tab 1: General Release Catalog ---------------------------------------------------------------------------------

type CatalogLoad = { phase: 'loading' } | { phase: 'error' } | { phase: 'ready'; data: ReleaseCatalogPage }

function CatalogDirectory({
  initial,
  artistId,
  onArtistIdChange,
  externalRefresh,
  onAppleChanged,
}: {
  initial: ReturnType<typeof initialCatalogParams>
  artistId: string
  onArtistIdChange: (artistId: string) => void
  externalRefresh: number
  onAppleChanged: () => void
}) {
  const { showToast } = useToast()
  const [load, setLoad] = useState<CatalogLoad>({ phase: 'loading' })
  const [attempt, setAttempt] = useState(0)
  const [search, setSearch] = useState(initial.q)
  const [query, setQuery] = useState(initial.q.trim())
  const [type, setType] = useState<ReleaseCatalogType>(initial.type)
  const [year, setYear] = useState(initial.year)
  const [issuesOnly, setIssuesOnly] = useState(initial.issuesOnly)
  const [sort, setSort] = useState<ReleaseCatalogSort>('newest')
  const [offset, setOffset] = useState(0)
  const [inspecting, setInspecting] = useState<ReleaseCatalogRow | null>(null)
  const [appleRow, setAppleRow] = useState<ReleaseDirectoryRow | null>(null)
  const [loadingAppleId, setLoadingAppleId] = useState<string | null>(null)
  const [actionError, setActionError] = useState('')

  useEffect(() => {
    const timer = setTimeout(() => {
      setQuery(search.trim())
      setOffset(0)
    }, 300)
    return () => clearTimeout(timer)
  }, [search])

  const reload = useCallback(() => setAttempt((n) => n + 1), [])

  useEffect(() => {
    const controller = new AbortController()
    const params = new URLSearchParams({
      type,
      sort,
      issues: issuesOnly ? 'only' : 'all',
      offset: String(offset),
      limit: String(RELEASE_DIRECTORY_PAGE_SIZE),
    })
    if (query) params.set('search', query)
    if (year) params.set('year', year)
    if (artistId) params.set('artist_id', artistId)
    fetch(`/api/releases/directory?${params}`, { cache: 'no-store', signal: controller.signal })
      .then(async (response) => {
        const data = (await response.json().catch(() => null)) as ReleaseCatalogPage | null
        if (!response.ok || !data?.releases) throw new Error('load')
        setLoad({ phase: 'ready', data })
      })
      .catch(() => {
        if (!controller.signal.aborted) setLoad({ phase: 'error' })
      })
    return () => controller.abort()
  }, [query, type, year, artistId, issuesOnly, sort, offset, attempt, externalRefresh])

  const openAppleDialog = async (row: ReleaseCatalogRow) => {
    setLoadingAppleId(row.id)
    setActionError('')
    try {
      const response = await fetch(`/api/releases/${row.id}/apple-music`, { cache: 'no-store' })
      const data = (await response.json().catch(() => null)) as { release?: ReleaseDirectoryRow; error?: string } | null
      if (!response.ok || !data?.release) throw new Error(data?.error || 'Could not load Apple Music status for this release.')
      setAppleRow(data.release)
    } catch (error) {
      setActionError(error instanceof Error ? error.message : 'Could not open Apple Music details.')
    } finally {
      setLoadingAppleId(null)
    }
  }

  const clear = () => {
    setSearch('')
    setQuery('')
    setType('all')
    setYear('')
    onArtistIdChange('')
    setIssuesOnly(false)
    setOffset(0)
  }

  const page = load.phase === 'ready' ? load.data : null
  const filtered = Boolean(query || type !== 'all' || year || artistId || issuesOnly)

  return (
    <div className="release-directory">
      <div className="release-directory-controls">
        <SearchField
          label="Search release catalog"
          placeholder="Title, credited artist or Spotify ID"
          value={search}
          maxLength={100}
          onValueChange={setSearch}
          onClear={() => { setSearch(''); setQuery(''); setOffset(0) }}
        />
        <NativeSelect
          aria-label="Sort releases"
          value={sort}
          onChange={(event) => { setSort(event.target.value as ReleaseCatalogSort); setOffset(0) }}
        >
          {RELEASE_CATALOG_SORTS.map((value) => (
            <option key={value} value={value}>{RELEASE_CATALOG_SORT_LABELS[value]}</option>
          ))}
        </NativeSelect>
      </div>

      <div className="release-catalog-filters">
        <NativeSelect
          aria-label="Release year"
          value={year}
          wrapperClassName="admin-year-select"
          onChange={(event) => { setYear(event.target.value); setOffset(0) }}
        >
          <option value="">Any year</option>
          {(page?.years ?? []).map((y) => <option key={y} value={y}>{y}</option>)}
        </NativeSelect>
        <NativeSelect
          aria-label="Filter by tracked artist"
          value={artistId}
          wrapperClassName="release-artist-select"
          onChange={(event) => { onArtistIdChange(event.target.value); setOffset(0) }}
        >
          <option value="">All artists</option>
          {(page?.artists ?? []).map((artist) => (
            <option key={artist.id} value={artist.id}>
              {artist.disambiguation ? `${artist.artist_name} (${artist.disambiguation})` : artist.artist_name}
              {` (${artist.release_count})`}
            </option>
          ))}
        </NativeSelect>
        {filtered && (
          <Button type="button" variant="ghost" onClick={clear}>Clear filters</Button>
        )}
      </div>

      <ChipGroup label="Filter releases by type" scroll>
        {RELEASE_CATALOG_TYPES.map((value) => (
          <FilterChip
            key={value}
            selected={type === value}
            onClick={() => { setType(value); setOffset(0) }}
            count={page ? page.type_counts[value] : undefined}
          >
            {RELEASE_CATALOG_TYPE_LABELS[value]}
          </FilterChip>
        ))}
        {((page?.inconsistency_total ?? 0) > 0 || issuesOnly) && (
          <FilterChip
            selected={issuesOnly}
            onClick={() => { setIssuesOnly(!issuesOnly); setOffset(0) }}
            count={page ? page.inconsistency_total : undefined}
          >
            Metadata notes
          </FilterChip>
        )}
      </ChipGroup>

      {actionError && <Alert tone="danger">{actionError}</Alert>}

      {load.phase === 'loading' ? <AdminRecordsLoading label="Loading release catalog" />
        : load.phase === 'error' ? <ErrorState title="Could not load releases" description="Check your connection and try again." onRetry={() => { setLoad({ phase: 'loading' }); reload() }} />
        : load.data.total_all === 0 ? <EmptyState icon={Disc3} title="No releases yet" description="Releases appear here once tracked artists release music on Spotify." />
        : load.data.releases.length === 0 ? (
          <EmptyState icon={Disc3} title="No releases match" description="Try a different search or filter." actionLabel="Clear search and filters" onAction={clear} />
        ) : (
          <>
            <p className="release-directory-count" role="status">
              {load.data.total === load.data.total_all
                ? `${load.data.total} ${load.data.total === 1 ? 'release' : 'releases'}`
                : `${load.data.total} of ${load.data.total_all} releases`}
            </p>
            <IdentityList className="admin-directory">
              {load.data.releases.map((row) => (
                <CatalogReleaseRowItem
                  key={row.id}
                  row={row}
                  busy={loadingAppleId === row.id}
                  onInspect={() => setInspecting(row)}
                  onApple={() => void openAppleDialog(row)}
                />
              ))}
            </IdentityList>
            <DirectoryPager offset={load.data.offset} limit={load.data.limit} total={load.data.total} noun="Releases" onPage={setOffset} />
          </>
        )}

      <ReleaseDetailsDialog
        release={inspecting}
        onClose={() => setInspecting(null)}
        onManageApple={(row) => {
          setInspecting(null)
          void openAppleDialog(row)
        }}
      />

      {appleRow && (
        <ReleaseAppleMusicDialog
          open
          onOpenChange={(open) => { if (!open) setAppleRow(null) }}
          release={appleRow}
          onDone={(message) => {
            reload()
            onAppleChanged()
            showToast({ title: 'Release updated', description: message, type: 'success', duration: 6000 })
          }}
        />
      )}
    </div>
  )
}

function CatalogReleaseRowItem({
  row,
  busy,
  onInspect,
  onApple,
}: {
  row: ReleaseCatalogRow
  busy: boolean
  onInspect: () => void
  onApple: () => void
}) {
  const art = row.image_url && isTrustedArtworkUrl(row.image_url) ? row.image_url : null
  const date = safeDate(row.release_date)
  const spotifyHref = isSpotifyAlbumUrl(row.spotify_url) ? row.spotify_url : null
  const appleHref = appleReleaseLinkMatches(row.apple_music_url, row.apple_music_id, row.apple_music_kind)
    ? (row.apple_music_url as string)
    : null
  const primaryArtistHref = row.artist_id ? artistPath({ id: row.artist_id, slug: row.artist_slug }) : null

  return (
    <IdentityRow
      thumb={<IdentityThumb src={art} kind="release" size={44} />}
      title={<span className="release-row-title">{row.name}</span>}
      meta={(
        <>
          <span>
            {row.credits.length > 0 ? (
              row.credits.map((credit, index) => {
                const href = credit.artist_id
                  ? artistPath({ id: credit.artist_id, slug: credit.slug })
                  : credit.spotify_id ? spotifyArtistPath(credit.spotify_id) : null
                return (
                  <span key={`${index}-${credit.name}`}>
                    {index > 0 && ', '}
                    {href ? <Link href={href} className="hover:underline">{credit.name}</Link> : credit.name}
                  </span>
                )
              })
            ) : primaryArtistHref && row.artist_name ? (
              <Link href={primaryArtistHref} className="hover:underline">{row.artist_name}</Link>
            ) : (
              row.artist_name || 'Unknown artist'
            )}
            {' · '}
            {releaseTypeLabel(row.release_type)}
            {date ? ` · ${date}` : ''}
            {row.total_tracks ? ` · ${row.total_tracks} ${row.total_tracks === 1 ? 'track' : 'tracks'}` : ''}
          </span>
          {(appleHref || row.inconsistencies.length > 0) && (
            <span className="release-row-flags">
              {appleHref && <Badge variant="success">Apple Music linked</Badge>}
              {row.inconsistencies.slice(0, 2).map((id) => (
                <Badge key={id} variant="outline">{RELEASE_INCONSISTENCY_LABELS[id]}</Badge>
              ))}
              {row.inconsistencies.length > 2 && (
                <Badge variant="outline">+{row.inconsistencies.length - 2} more</Badge>
              )}
            </span>
          )}
        </>
      )}
      actions={(
        <>
          {spotifyHref && (
            <IconButton asChild variant="outline" label={`Open ${row.name} on Spotify`}>
              <a href={spotifyHref} target="_blank" rel="noopener noreferrer" title="Open in Spotify">
                <SpotifyIcon />
              </a>
            </IconButton>
          )}
          {appleHref && (
            <IconButton asChild variant="outline" label={`Open ${row.name} on Apple Music`}>
              <a href={appleHref} target="_blank" rel="noopener noreferrer" title="Open in Apple Music">
                <AppleMusicIcon />
              </a>
            </IconButton>
          )}
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <IconButton type="button" label={`More actions for ${row.name}`} variant="outline" disabled={busy}>
                <MoreHorizontal aria-hidden="true" />
              </IconButton>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem onSelect={onInspect}><Info aria-hidden="true" />View stored metadata</DropdownMenuItem>
              {primaryArtistHref && (
                <DropdownMenuItem asChild>
                  <Link href={primaryArtistHref}><UserRound aria-hidden="true" />Open artist profile</Link>
                </DropdownMenuItem>
              )}
              {spotifyHref && (
                <DropdownMenuItem asChild>
                  <a href={spotifyHref} target="_blank" rel="noopener noreferrer"><ExternalLink aria-hidden="true" />Open in Spotify</a>
                </DropdownMenuItem>
              )}
              {appleHref && (
                <DropdownMenuItem asChild>
                  <a href={appleHref} target="_blank" rel="noopener noreferrer"><ExternalLink aria-hidden="true" />Open in Apple Music</a>
                </DropdownMenuItem>
              )}
              <DropdownMenuItem onSelect={onApple}>
                <AppleMusicIcon />{appleHref ? 'Change Apple Music link' : 'Find on Apple Music'}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </>
      )}
    />
  )
}

function ReleaseDetailsDialog({
  release,
  onClose,
  onManageApple,
}: {
  release: ReleaseCatalogRow | null
  onClose: () => void
  onManageApple: (row: ReleaseCatalogRow) => void
}) {
  if (!release) return null
  const date = safeDate(release.release_date)
  const spotifyHref = isSpotifyAlbumUrl(release.spotify_url) ? release.spotify_url : null
  const appleHref = appleReleaseLinkMatches(release.apple_music_url, release.apple_music_id, release.apple_music_kind)
    ? (release.apple_music_url as string)
    : null
  const ownerHref = release.artist_id ? artistPath({ id: release.artist_id, slug: release.artist_slug }) : null

  return (
    <Dialog open onOpenChange={(next) => { if (!next) onClose() }}>
      <DialogContent size="form">
        <DialogHeader>
          <DialogTitle>{release.name}</DialogTitle>
          <DialogDescription>
            {releaseTypeLabel(release.release_type)}
            {date ? ` · ${date}` : ''}
            {release.total_tracks ? ` · ${release.total_tracks} ${release.total_tracks === 1 ? 'track' : 'tracks'}` : ''}
          </DialogDescription>
        </DialogHeader>
        <DialogBody>
          <div className="release-details">
            <dl className="admin-facts">
              <div className="contents">
                <dt>Spotify ID</dt>
                <dd className="release-mono">{release.spotify_id}</dd>
              </div>
              <div className="contents">
                <dt>Spotify link</dt>
                <dd>
                  {spotifyHref ? (
                    <a href={spotifyHref} target="_blank" rel="noopener noreferrer" className="underline">Open in Spotify</a>
                  ) : 'Not stored'}
                </dd>
              </div>
              <div className="contents">
                <dt>Stored in Show Tracker</dt>
                <dd>{release.created_at ? formatAdminTimestamp(release.created_at) : 'Unknown'}</dd>
              </div>
              <div className="contents">
                <dt>Primary artist</dt>
                <dd>
                  {ownerHref && release.artist_name ? (
                    <Link href={ownerHref} className="underline">{release.artist_name}</Link>
                  ) : (release.artist_name || 'None')}
                  {release.artist_is_active === true ? ' · Tracking on' : release.artist_is_active === false ? ' · Tracking off' : ''}
                </dd>
              </div>
              <div className="contents">
                <dt>Owner last checked</dt>
                <dd>{release.artist_last_checked ? formatAdminTimestamp(release.artist_last_checked) : 'Never'}</dd>
              </div>
              <div className="contents">
                <dt>Apple Music</dt>
                <dd>
                  {appleHref ? (
                    <a href={appleHref} target="_blank" rel="noopener noreferrer" className="underline">
                      Linked ({release.apple_music_kind === 'song' ? 'song' : 'release'} #{release.apple_music_id})
                    </a>
                  ) : 'Not linked (optional)'}
                </dd>
              </div>
            </dl>

            <div className="release-details-section">
              <h3 className="admin-section-title">Credited artists</h3>
              {release.credits.length === 0 ? (
                <p className="release-matching-fine">No credited artists stored on this release.</p>
              ) : (
                <ul className="admin-samples">
                  {release.credits.map((credit, index) => {
                    const href = credit.artist_id
                      ? artistPath({ id: credit.artist_id, slug: credit.slug })
                      : credit.spotify_id ? spotifyArtistPath(credit.spotify_id) : null
                    return (
                      <li key={`${index}-${credit.name}`}>
                        {href ? <Link href={href}>{credit.name}</Link> : credit.name}
                        <span>
                          {credit.artist_id
                            ? credit.is_active ? ' · Tracked artist' : ' · Untracked artist record'
                            : credit.spotify_id ? ' · Spotify credit (no local artist record)' : ' · Name only'}
                        </span>
                      </li>
                    )
                  })}
                </ul>
              )}
            </div>

            {release.inconsistencies.length > 0 && (
              <div className="release-details-section">
                <h3 className="admin-section-title">Metadata notes</h3>
                <ul className="admin-samples">
                  {release.inconsistencies.map((id) => (
                    <li key={id}>
                      <strong>{RELEASE_INCONSISTENCY_LABELS[id]}:</strong>{' '}
                      <span>{RELEASE_INCONSISTENCY_DESCRIPTIONS[id]}</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        </DialogBody>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => onManageApple(release)}>
            <AppleMusicIcon />{appleHref ? 'Change Apple Music link' : 'Find on Apple Music'}
          </Button>
          <Button type="button" onClick={onClose}>Close</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

// ---- Tab 2: Spotify Tracking & Metadata Visibility ------------------------------------------------------------------

function SpotifyVisibilityTab({
  onViewArtistReleases,
  externalRefresh,
}: {
  onViewArtistReleases: (artistId: string) => void
  externalRefresh: number
}) {
  const { showToast } = useToast()
  const [summaryLoad, setSummaryLoad] = useState<CatalogLoad>({ phase: 'loading' })
  const [issuesLoad, setIssuesLoad] = useState<CatalogLoad>({ phase: 'loading' })
  const [attempt, setAttempt] = useState(0)
  const [inspecting, setInspecting] = useState<ReleaseCatalogRow | null>(null)
  const [appleRow, setAppleRow] = useState<ReleaseDirectoryRow | null>(null)
  const [actionError, setActionError] = useState('')

  const openAppleDialog = async (row: ReleaseCatalogRow) => {
    setActionError('')
    try {
      const response = await fetch(`/api/releases/${row.id}/apple-music`, { cache: 'no-store' })
      const data = (await response.json().catch(() => null)) as { release?: ReleaseDirectoryRow; error?: string } | null
      if (!response.ok || !data?.release) throw new Error(data?.error || 'Could not load Apple Music status for this release.')
      setAppleRow(data.release)
    } catch (error) {
      setActionError(error instanceof Error ? error.message : 'Could not open Apple Music details.')
    }
  }

  useEffect(() => {
    const controller = new AbortController()
    fetch('/api/releases/directory?limit=1', { cache: 'no-store', signal: controller.signal })
      .then(async (response) => {
        const data = (await response.json().catch(() => null)) as ReleaseCatalogPage | null
        if (!response.ok || !data?.spotify) throw new Error('load')
        setSummaryLoad({ phase: 'ready', data })
      })
      .catch(() => { if (!controller.signal.aborted) setSummaryLoad({ phase: 'error' }) })

    fetch('/api/releases/directory?issues=only&limit=25', { cache: 'no-store', signal: controller.signal })
      .then(async (response) => {
        const data = (await response.json().catch(() => null)) as ReleaseCatalogPage | null
        if (!response.ok || !data?.releases) throw new Error('load')
        setIssuesLoad({ phase: 'ready', data })
      })
      .catch(() => { if (!controller.signal.aborted) setIssuesLoad({ phase: 'error' }) })

    return () => controller.abort()
  }, [attempt, externalRefresh])

  if (summaryLoad.phase === 'loading') return <AdminRecordsLoading label="Loading Spotify tracking overview" />
  if (summaryLoad.phase === 'error') {
    return (
      <ErrorState
        title="Could not load Spotify tracking overview"
        description="Check your connection and try again."
        onRetry={() => { setSummaryLoad({ phase: 'loading' }); setAttempt((n) => n + 1) }}
      />
    )
  }

  const { data } = summaryLoad
  const sp = data.spotify
  const issueRows = issuesLoad.phase === 'ready' ? issuesLoad.data.releases : []

  return (
    <div className="release-directory">
      <section className="release-matching" aria-labelledby="spotify-visibility-title">
        <div className="release-matching-head">
          <h2 id="spotify-visibility-title" className="release-matching-title">
            <SpotifyIcon />Spotify discovery and metadata
          </h2>
          <Badge variant={sp.configured ? 'success' : 'warning'}>{sp.configured ? 'Configured' : 'Not configured'}</Badge>
        </div>
        <p className="release-matching-fine">
          Spotify is the authoritative source for release discovery, artwork, track counts and credited artists. V2 keeps no separate sync run table: the timestamps below come directly from each artist&apos;s last check time and stored release records.
        </p>
        <dl className="release-matching-figures">
          <div><dt>Stored releases</dt><dd>{data.total_all}</dd></div>
          <div><dt>Tracked artists</dt><dd>{sp.tracked_artists} of {sp.total_artists}</dd></div>
          <div><dt>Artists checked</dt><dd>{sp.checked_artists}</dd></div>
          <div><dt>Metadata notes</dt><dd>{data.inconsistency_total}</dd></div>
        </dl>
        <dl className="admin-facts">
          <div className="contents">
            <dt>Most recent artist check</dt>
            <dd>{sp.newest_check ? formatAdminTimestamp(sp.newest_check) : 'Never'}</dd>
          </div>
          <div className="contents">
            <dt>Oldest tracked artist check</dt>
            <dd>{sp.oldest_check ? formatAdminTimestamp(sp.oldest_check) : 'Never'}</dd>
          </div>
        </dl>
        <div className="release-matching-actions">
          <Button variant="outline" asChild>
            <Link href="/my-profile/settings/admin/artists">Manage artist tracking</Link>
          </Button>
          <Button variant="ghost" asChild>
            <Link href="/my-profile/settings/admin/integrations">Open Integrations &amp; Jobs</Link>
          </Button>
        </div>
      </section>

      <section className="release-matching" aria-labelledby="spotify-inconsistencies-title">
        <div className="release-matching-head">
          <h2 id="spotify-inconsistencies-title" className="release-matching-title">
            {data.inconsistency_total > 0 ? <AlertTriangle aria-hidden="true" /> : <CheckCircle2 aria-hidden="true" className="text-success" />}
            Metadata consistency checks
          </h2>
          <Badge variant={data.inconsistency_total > 0 ? 'outline' : 'success'}>
            {data.inconsistency_total === 0 ? 'Consistent' : `${data.inconsistency_total} ${data.inconsistency_total === 1 ? 'release' : 'releases'}`}
          </Badge>
        </div>
        <p className="release-matching-fine">
          Derived from stored release and artist records only. A missing Apple Music link is optional and is never treated as a metadata issue.
        </p>
        {data.inconsistency_total === 0 ? (
          <p className="release-matching-fine">Every stored release has consistent Spotify identity, artwork, track count and artist tracking links.</p>
        ) : issuesLoad.phase === 'loading' ? (
          <p className="release-matching-fine">Loading metadata notes…</p>
        ) : (
          <IdentityList className="admin-directory">
            {issueRows.map((row) => {
              const art = row.image_url && isTrustedArtworkUrl(row.image_url) ? row.image_url : null
              const ownerHref = row.artist_id ? artistPath({ id: row.artist_id, slug: row.artist_slug }) : null
              return (
                <IdentityRow
                  key={row.id}
                  thumb={<IdentityThumb src={art} kind="release" size={44} />}
                  title={<span className="release-row-title">{row.name}</span>}
                  meta={(
                    <>
                      <span>{row.artist_name || 'No owning artist'} · {releaseTypeLabel(row.release_type)} · {safeDate(row.release_date) ?? row.release_date}</span>
                      <span className="release-row-flags">
                        {row.inconsistencies.map((id) => (
                          <Badge key={id} variant="outline">{RELEASE_INCONSISTENCY_LABELS[id]}</Badge>
                        ))}
                      </span>
                    </>
                  )}
                  actions={(
                    <>
                      <Button variant="outline" onClick={() => setInspecting(row)}>Inspect</Button>
                      {ownerHref && (
                        <Button variant="ghost" asChild><Link href={ownerHref}>Artist</Link></Button>
                      )}
                    </>
                  )}
                />
              )
            })}
          </IdentityList>
        )}
      </section>

      <section className="release-matching" aria-labelledby="spotify-artists-title">
        <div className="release-matching-head">
          <h2 id="spotify-artists-title" className="release-matching-title">Tracked &amp; release-owning artists</h2>
          <Badge variant="outline">{data.artists.length}</Badge>
        </div>
        {data.artists.length === 0 ? (
          <p className="release-matching-fine">No tracked artists or stored releases yet.</p>
        ) : (
          <IdentityList className="admin-directory">
            {data.artists.map((artist) => (
              <IdentityRow
                key={artist.id}
                thumb={<IdentityThumb src={null} kind="artist" size={44} />}
                title={<Link href={artistPath({ id: artist.id, slug: artist.slug })} className="hover:underline">{artist.artist_name}</Link>}
                meta={(
                  <>
                    <span>
                      {artist.release_count} {artist.release_count === 1 ? 'release' : 'releases'}
                      {artist.last_checked ? ` · Checked ${formatAdminTimestamp(artist.last_checked)}` : ' · Never checked'}
                    </span>
                    <span className="release-row-flags">
                      <Badge variant={artist.is_active ? 'info' : 'outline'}>{artist.is_active ? 'Tracking on' : 'Tracking off'}</Badge>
                      {!artist.spotify_id && <Badge variant="outline">No Spotify ID</Badge>}
                    </span>
                  </>
                )}
                actions={(
                  <>
                    <Button variant="outline" onClick={() => onViewArtistReleases(artist.id)}>View releases</Button>
                    {isSpotifyArtistUrl(artist.spotify_url) && (
                      <IconButton asChild variant="outline" label={`Open ${artist.artist_name} on Spotify`}>
                        <a href={artist.spotify_url} target="_blank" rel="noopener noreferrer" title="Open in Spotify">
                          <SpotifyIcon />
                        </a>
                      </IconButton>
                    )}
                  </>
                )}
              />
            ))}
          </IdentityList>
        )}
      </section>

      <ReleaseDetailsDialog
        release={inspecting}
        onClose={() => setInspecting(null)}
        onManageApple={(row) => {
          setInspecting(null)
          void openAppleDialog(row)
        }}
      />
      {actionError && <Alert tone="danger">{actionError}</Alert>}
      {appleRow && (
        <ReleaseAppleMusicDialog
          open
          onOpenChange={(open) => { if (!open) setAppleRow(null) }}
          release={appleRow}
          onDone={(message) => {
            setAttempt((n) => n + 1)
            showToast({ title: 'Release updated', description: message, type: 'success', duration: 6000 })
          }}
        />
      )}
    </div>
  )
}

// ---- Tab 3: Apple Music Association Management (MAINT-21 preserved) -------------------------------------------------

type Load = { phase: 'loading' } | { phase: 'error' } | { phase: 'ready'; data: ReleaseDirectory }

const STATUS_TONE: Record<ReleaseDirectoryRow['status'], 'success' | 'info' | 'outline' | 'warning' | 'neutral'> = {
  automatic: 'success', manual: 'success', disabled: 'neutral', failed: 'warning', unmatched: 'outline', not_searched: 'outline',
}

function AppleMusicDirectory({ onChanged }: { onChanged: () => void }) {
  const { showToast } = useToast()
  const [load, setLoad] = useState<Load>({ phase: 'loading' })
  const [attempt, setAttempt] = useState(0)
  const [search, setSearch] = useState('')
  const [query, setQuery] = useState('')
  const [status, setStatus] = useState<ReleaseStatusFilter>('all')
  const [sort, setSort] = useState<ReleaseSort>('newest')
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
  }, [search])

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
      const response = await fetch(`/api/releases/${id}/apple-music`, { cache: 'no-store' })
      const data = await response.json().catch(() => null) as { release?: ReleaseDirectoryRow; counts?: ReleaseCounts } | null
      if (response.ok && data?.release && data.counts) {
        const { release, counts } = data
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
      setActionError(`${row.name}: ${error instanceof Error ? error.message : 'Could not update the release.'}`)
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
      setUnlinkError(error instanceof Error ? error.message : 'Could not remove the link.')
    } finally {
      setBusyId(null)
    }
  }

  const changeStatus = (next: ReleaseStatusFilter) => { setStatus(next); setLoad({ phase: 'loading' }) }
  const clear = () => { setSearch(''); setQuery(''); setStatus('all') }

  return (
    <div className="release-directory">
      <MatchingPanel refresh={matchingKey} counts={load.phase === 'ready' ? load.data.counts : null} onRan={() => { setAttempt((n) => n + 1); onChanged() }} />
      <div className="release-directory-controls">
        <SearchField label="Search releases" placeholder="Release title or artist" value={search} maxLength={100} onValueChange={setSearch} />
        <NativeSelect aria-label="Sort releases" value={sort} onChange={(event) => setSort(event.target.value as ReleaseSort)}>
          {RELEASE_SORTS.map((value) => <option key={value} value={value}>{SORT_LABEL[value]}</option>)}
        </NativeSelect>
      </div>
      <ChipGroup label="Filter releases by Apple Music status" scroll>
        {RELEASE_STATUS_FILTERS.map((filter) => (
          <FilterChip key={filter} selected={status === filter} onClick={() => changeStatus(filter)}
            count={load.phase === 'ready' ? countFor(load.data.counts, filter) : undefined}>{FILTER_LABEL[filter]}</FilterChip>
        ))}
      </ChipGroup>
      {actionError && <Alert tone="danger">{actionError}</Alert>}

      {load.phase === 'loading' ? <AdminRecordsLoading label="Loading releases" />
        : load.phase === 'error' ? <ErrorState title="Could not load releases" description="Check your connection and try again." onRetry={() => { setLoad({ phase: 'loading' }); setAttempt(attempt + 1) }} />
        : load.data.counts.all === 0 ? <EmptyState icon={Disc3} title="No releases yet" description="Releases appear here once tracked artists release music on Spotify." />
        : load.data.releases.length === 0 ? (
          <EmptyState icon={Disc3} title="No releases match" description="Try a different search or filter." actionLabel="Clear search and filter" onAction={clear} />
        ) : (
          <>
            <p className="release-directory-count" role="status">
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
          <Button variant="outline" onClick={onApple} disabled={busy}>
            <AppleMusicIcon />{linked ? 'Apple Music' : 'Find on Apple Music'}
          </Button>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <IconButton type="button" label={`More actions for ${row.name}`} variant="outline" disabled={busy}>
                <MoreHorizontal aria-hidden="true" />
              </IconButton>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              {linked && isAppleMusicReleaseUrl(row.apple_music_url) && (
                <DropdownMenuItem asChild><a href={row.apple_music_url} target="_blank" rel="noopener noreferrer"><ExternalLink aria-hidden="true" />Open in Apple Music</a></DropdownMenuItem>
              )}
              {row.spotify_url && (
                <DropdownMenuItem asChild><a href={row.spotify_url} target="_blank" rel="noopener noreferrer"><SpotifyIcon />Open in Spotify</a></DropdownMenuItem>
              )}
              {row.artist_id && (
                <DropdownMenuItem asChild><Link href={artistPath({ id: row.artist_id, slug: row.artist_slug })}><UserRound aria-hidden="true" />Open artist</Link></DropdownMenuItem>
              )}
              <DropdownMenuItem onSelect={onApple}><Search aria-hidden="true" />{linked ? 'Change Apple Music link' : 'Search or paste a link'}</DropdownMenuItem>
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

function safeDate(value: string | null): string | null {
  if (!value) return null
  try { return format(parseISO(value), 'MMM d, yyyy') } catch { return null }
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
      setError(caught instanceof Error ? caught.message : 'Something went wrong. Try again.')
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
    showToast({ title: enabled ? 'Automatic matching on' : 'Automatic matching off', description: enabled ? 'Releases are searched in small batches on the schedule.' : 'No further automatic searches. Links already made are kept.', type: 'success', duration: 5000 })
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
  return (
    <section className="release-matching" aria-labelledby="release-matching-title">
      <div className="release-matching-head">
        <h2 id="release-matching-title" className="release-matching-title"><AppleMusicIcon />Automatic Apple Music matching</h2>
        <Badge variant={status.enabled ? 'success' : 'outline'}>{status.enabled ? 'On' : 'Off'}</Badge>
        {status.running && <Badge variant="info">Running</Badge>}
      </div>
      <p className="release-matching-fine">
        {status.enabled
          ? 'Unlinked releases are searched on the server in small batches and checked again every day until they are linked or set to "Don\'t search". You can close this page.'
          : 'Off: nothing is searched automatically. Turn it on to search every unlinked release in small batches on the server, then once a day for anything still unmatched.'}
      </p>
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
          <Link href="/my-profile/settings/admin/integrations">Operational overview</Link>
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
