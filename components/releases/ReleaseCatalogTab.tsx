'use client'

import { useCallback, useEffect, useState } from 'react'
import Link from '@/components/PressLink'
import { format, parseISO } from 'date-fns'
import { Disc3, Info, Link2, MoreHorizontal, UserRound } from 'lucide-react'
import { AdminRecordsLoading } from '@/components/AdminWorkspace'
import { AdminFilters } from '@/components/admin/AdminFilters'
import { AppleMusicIcon } from '@/components/AppleMusicIcon'
import { DirectoryPager } from '@/components/admin/EntitySearchFilter'
import { ReleaseAppleMusicDialog, readReleaseAppleMusic } from '@/components/releases/ReleaseAppleMusicDialog'
import { SpotifyIcon } from '@/components/SpotifyIcon'
import { Alert } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button, IconButton } from '@/components/ui/button'
import { ChipGroup, FilterChip } from '@/components/ui/chip'
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { IdentityList, IdentityRow, IdentityThumb } from '@/components/ui/identity-row'
import { SearchField } from '@/components/ui/search-field'
import { NativeSelect } from '@/components/ui/select'
import { EmptyState, ErrorState } from '@/components/ui/state-panel'
import { useToast } from '@/components/ui/toast'
import { formatAdminTimestamp } from '@/lib/admin-time'
import { appleReleaseLinkMatches } from '@/lib/apple-music-release'
import { artistPath, isTrustedArtworkUrl, spotifyArtistPath } from '@/lib/entities'
import { failureText } from '@/lib/failure-text'
import { useReturnedScroll, useReturnMemory } from '@/lib/navigation-history'
import { useRememberedIn } from '@/lib/page-memory'
import { releaseTypeLabel, type ReleaseDirectoryRow } from '@/lib/release-apple-music'
import {
  RELEASE_CATALOG_SORTS, RELEASE_CATALOG_SORT_LABELS, RELEASE_CATALOG_TYPES, RELEASE_CATALOG_TYPE_LABELS,
  RELEASE_DIRECTORY_PAGE_SIZE, RELEASE_INCONSISTENCY_DESCRIPTIONS, RELEASE_INCONSISTENCY_LABELS, isSpotifyAlbumUrl,
  type ReleaseCatalogPage, type ReleaseCatalogRow, type ReleaseCatalogSort, type ReleaseCatalogType,
} from '@/lib/release-directory'
import './release-management.css'
import '@/components/settings/admin-directory.css'

// MAINT-22 (AC-04): the Catalog tab of Release Management, the general tracked release catalog (Spotify is the
// authoritative source for discovery, artwork and metadata), with the release details dialog the Spotify tab shares.

export function initialCatalogParams(params: URLSearchParams) {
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

export type CatalogLoad = { phase: 'loading' } | { phase: 'error' } | { phase: 'ready'; data: ReleaseCatalogPage }

export function CatalogDirectory({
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
  const memory = useReturnMemory('admin:releases')
  useReturnedScroll(memory, load.phase === 'ready')
  const [query, setQuery] = useRememberedIn(memory, 'query', initial.q.trim())
  const [search, setSearch] = useState(query)
  const [type, setType] = useRememberedIn<ReleaseCatalogType>(memory, 'type', initial.type)
  const [year, setYear] = useRememberedIn(memory, 'year', initial.year)
  const [issuesOnly, setIssuesOnly] = useRememberedIn(memory, 'issuesOnly', initial.issuesOnly)
  const [sort, setSort] = useRememberedIn<ReleaseCatalogSort>(memory, 'sort', 'newest')
  const [offset, setOffset] = useRememberedIn(memory, 'offset', 0)
  const [inspecting, setInspecting] = useState<ReleaseCatalogRow | null>(null)
  const [appleRow, setAppleRow] = useState<ReleaseDirectoryRow | null>(null)
  const [loadingAppleId, setLoadingAppleId] = useState<string | null>(null)
  const [actionError, setActionError] = useState('')

  useEffect(() => {
    // Only a changed search starts at the first page: the page the list came back to, or one just chosen, stays.
    if (search.trim() === query) return
    const timer = setTimeout(() => {
      setQuery(search.trim())
      setOffset(0)
    }, 300)
    return () => clearTimeout(timer)
  }, [search, query, setQuery, setOffset])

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
      setAppleRow((await readReleaseAppleMusic(row.id)).release)
    } catch (error) {
      setActionError(failureText(error, 'Could not open Apple Music details.'))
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
    <div className="admin-directory-page">
      <div className="admin-toolbar">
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
      <AdminFilters active={[
        ...(year ? [{ key: 'year', label: year, clear: () => { setYear(''); setOffset(0) } }] : []),
        ...(artistId ? [{ key: 'artist', label: `Artist: ${page?.artists.find((artist) => artist.id === artistId)?.artist_name ?? 'selected'}`, clear: () => { onArtistIdChange(''); setOffset(0) } }] : []),
        ...(type !== 'all' ? [{ key: 'type', label: RELEASE_CATALOG_TYPE_LABELS[type], clear: () => { setType('all'); setOffset(0) } }] : []),
        ...(issuesOnly ? [{ key: 'issues', label: 'Metadata notes', clear: () => { setIssuesOnly(false); setOffset(0) } }] : []),
      ]}>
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
      </AdminFilters>
      </div>

      {actionError && <Alert tone="danger">{actionError}</Alert>}

      {load.phase === 'loading' ? <AdminRecordsLoading label="Loading release catalog" />
        : load.phase === 'error' ? <ErrorState title="Could not load releases" description="Check your connection and try again." onRetry={() => { setLoad({ phase: 'loading' }); reload() }} />
        : load.data.total_all === 0 ? <EmptyState icon={Disc3} title="No releases yet" description="Releases appear here once tracked artists release music on Spotify." />
        : load.data.releases.length === 0 ? (
          <EmptyState plain icon={Disc3} title="No releases match" description="Try a different search or filter." actionLabel="Clear search and filters" onAction={clear} />
        ) : (
          <>
            <p className="admin-directory-count" role="status">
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
          {row.inconsistencies.length > 0 && (
            <span className="release-row-flags">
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
            <IconButton asChild variant="outline" className="admin-quick" label={`Open ${row.name} on Spotify`}>
              <a href={spotifyHref} target="_blank" rel="noopener noreferrer" title="Open on Spotify">
                <SpotifyIcon />
              </a>
            </IconButton>
          )}
          {appleHref && (
            <IconButton asChild variant="outline" className="admin-quick" label={`Open ${row.name} on Apple Music`}>
              <a href={appleHref} target="_blank" rel="noopener noreferrer" title="Open on Apple Music">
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
                  <a href={spotifyHref} target="_blank" rel="noopener noreferrer"><SpotifyIcon />Open on Spotify</a>
                </DropdownMenuItem>
              )}
              {appleHref && (
                <DropdownMenuItem asChild>
                  <a href={appleHref} target="_blank" rel="noopener noreferrer"><AppleMusicIcon />Open on Apple Music</a>
                </DropdownMenuItem>
              )}
              <DropdownMenuItem onSelect={onApple}>
                <Link2 aria-hidden="true" />{appleHref ? 'Change Apple Music link' : 'Add Apple Music link'}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </>
      )}
    />
  )
}

export function ReleaseDetailsDialog({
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
                    <a href={spotifyHref} target="_blank" rel="noopener noreferrer" className="underline">Open on Spotify</a>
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
                <dt>Artist last checked</dt>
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
            <Link2 aria-hidden="true" />{appleHref ? 'Change Apple Music link' : 'Add Apple Music link'}
          </Button>
          <Button type="button" onClick={onClose}>Close</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

export function safeDate(value: string | null): string | null {
  if (!value) return null
  try { return format(parseISO(value), 'MMM d, yyyy') } catch { return null }
}
