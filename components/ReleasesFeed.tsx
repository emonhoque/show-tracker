'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { addDays, format, parseISO, startOfWeek, subWeeks } from 'date-fns'
import { ChevronDown, ChevronRight, SearchX } from 'lucide-react'
import { AddArtistModal } from '@/components/AddArtistModal'
import { ArtistsListModal } from '@/components/ArtistsListModal'
import { ReleaseCard } from '@/components/ReleaseCard'
import { ReleaseCardSkeleton } from '@/components/ReleaseCardSkeleton'
import { ReleaseEmptyState } from '@/components/ReleaseEmptyState'
import { ReleaseErrorState } from '@/components/ReleaseErrorState'
import { MusicToolbar } from '@/components/MusicToolbar'
import { SpotifyDisclaimer } from '@/components/SpotifyDisclaimer'
import { ActionButton } from '@/components/ui/button'
import { PageTitleBar } from '@/components/ui/page-title-bar'
import { EmptyState } from '@/components/ui/state-panel'
import { useToast } from '@/components/ui/toast'
import { getReleaseArtistNames, normalizeReleaseSearch, readReleaseCatalog } from '@/lib/release-catalog'
import type { Release } from '@/lib/types'
import { useInfiniteScroll } from '@/lib/useInfiniteScroll'

interface ReleasesFeedProps {
  limit?: number
  days?: number
  weeks?: number
}

function groupReleasesByWeek(releases: Release[]) {
  const groups = new Map<string, Release[]>()
  for (const release of releases) {
    const week = format(startOfWeek(parseISO(release.release_date), { weekStartsOn: 0 }), 'yyyy-MM-dd')
    const items = groups.get(week)
    if (items) items.push(release)
    else groups.set(week, [release])
  }
  return [...groups.entries()]
}

function formatWeekLabel(week: string) {
  const thisWeek = startOfWeek(new Date(), { weekStartsOn: 0 })
  if (week === format(thisWeek, 'yyyy-MM-dd')) return 'This Week'
  if (week === format(subWeeks(thisWeek, 1), 'yyyy-MM-dd')) return 'Last Week'
  const start = parseISO(week)
  return `${format(start, 'MMM d')} – ${format(addDays(start, 6), 'MMM d')}`
}

export function ReleasesFeed({ limit = 50, days = 30, weeks = 0 }: ReleasesFeedProps) {
  const [releases, setReleases] = useState<Release[]>([])
  const [page, setPage] = useState(1)
  const [isLoading, setIsLoading] = useState(true)
  const [activeRefreshes, setActiveRefreshes] = useState(0)
  const [error, setError] = useState<string | null>(null)
  const [spotifyUnavailable, setSpotifyUnavailable] = useState(false)
  const [search, setSearch] = useState('')
  const [browseWeeks, setBrowseWeeks] = useState<Record<string, boolean>>({})
  const [searchWeeks, setSearchWeeks] = useState<Record<string, boolean>>({})
  const requestRef = useRef<AbortController | null>(null)
  const { showToast } = useToast()
  const isRefreshing = activeRefreshes > 0
  const query = normalizeReleaseSearch(search)
  const isSearching = query.length > 0

  const loadCatalog = useCallback(async (showLoading = true) => {
    requestRef.current?.abort()
    const request = new AbortController()
    requestRef.current = request
    setIsLoading(showLoading)
    setError(null)
    setSpotifyUnavailable(false)

    try {
      const result = await readReleaseCatalog({ days, weeks }, request.signal)
      if (request.signal.aborted) return
      setReleases(result.releases)
      setSpotifyUnavailable(result.unavailable)
      setPage(1)
    } catch (cause) {
      if (request.signal.aborted) return
      setError('Could not load recent releases.')
      console.error('Error loading releases:', cause)
    } finally {
      if (requestRef.current === request) {
        requestRef.current = null
        setIsLoading(false)
      }
    }
  }, [days, weeks])

  useEffect(() => {
    let disposed = false
    queueMicrotask(() => {
      if (!disposed) void loadCatalog()
    })
    return () => {
      disposed = true
      requestRef.current?.abort()
      requestRef.current = null
    }
  }, [loadCatalog])

  const refreshFromSpotify = async (announce: boolean) => {
    setActiveRefreshes(count => count + 1)
    try {
      const response = await fetch('/api/releases', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      })
      if (!response.ok) {
        const message = response.status === 503
          ? 'Spotify API not configured'
          : 'Failed to fetch releases from Spotify'
        throw new Error(message)
      }
      // A 200 can still carry per-artist failures (the route checks artists one by one), so read the
      // summary instead of announcing success for a refresh in which Spotify rejected some or all of them.
      const summary = await response.json().catch(() => null) as { totalArtists?: number; results?: { status?: string }[] } | null
      const failed = summary?.results?.filter(result => result.status === 'error').length ?? 0
      const checked = summary?.totalArtists ?? 0
      if (announce) {
        if (failed > 0 && failed >= checked) {
          showToast({
            title: 'Refresh Failed',
            description: 'Spotify could not be checked for any artist. The releases shown are from the last successful refresh.',
            type: 'error',
            duration: 4000,
          })
        } else if (failed > 0) {
          showToast({
            title: 'Refresh Partly Complete',
            description: `${failed} of ${checked} artists could not be checked. The rest were refreshed.`,
            type: 'info',
            duration: 4000,
          })
        } else {
          showToast({
            title: 'Refresh Complete',
            description: 'New releases have been fetched from Spotify',
            type: 'success',
            duration: 3000,
          })
        }
      }
    } catch (cause) {
      console.error('Error refreshing releases from Spotify:', cause)
      if (announce) {
        showToast({
          title: 'Refresh Failed',
          description: cause instanceof Error ? cause.message : 'Failed to fetch releases from Spotify',
          type: 'error',
          duration: 4000,
        })
      }
    } finally {
      await loadCatalog(false)
      setActiveRefreshes(count => count - 1)
    }
  }

  const searchIndex = useMemo(() => releases.map(release => ({
    release,
    text: normalizeReleaseSearch([release.name, ...getReleaseArtistNames(release.artists)].join(' ')),
  })), [releases])

  const matches = useMemo(() => {
    if (!query) return []
    const words = query.split(/\s+/)
    return searchIndex.filter(({ text }) => words.every(word => text.includes(word))).map(({ release }) => release)
  }, [query, searchIndex])

  const visible = isSearching ? matches : releases.slice(0, page * limit)
  const totalPages = Math.ceil(releases.length / limit)
  const hasMore = !isSearching && !error && !isLoading && page < totalPages
  const handleLoadMore = useCallback(() => {
    setPage(current => Math.min(current + 1, totalPages))
  }, [totalPages])

  useInfiniteScroll({ hasMore, isLoading: isRefreshing, onLoadMore: handleLoadMore })

  const updateSearch = (value: string) => {
    setSearch(value)
    setSearchWeeks({})
  }

  const visibleWeeks = isSearching ? searchWeeks : browseWeeks
  const setVisibleWeeks = isSearching ? setSearchWeeks : setBrowseWeeks
  const rangeLabel = weeks > 0 ? `Last ${weeks} ${weeks === 1 ? 'week' : 'weeks'}` : `Last ${days} days`

  return (
    <>
      <PageTitleBar title="Music" actions={<AddArtistModal onArtistAdded={() => void refreshFromSpotify(false)} />} />

      <MusicToolbar
        manageArtists={<ArtistsListModal onArtistRemoved={() => void loadCatalog(false)} />}
        refreshing={isRefreshing}
        refreshDisabled={isLoading || isRefreshing}
        onRefresh={() => void refreshFromSpotify(true)}
        search={search}
        onSearchChange={updateSearch}
        rangeLabel={rangeLabel}
      />

      {isLoading ? (
        <div className="release-grid" role="status">
          <span className="sr-only">Loading releases</span>
          {Array.from({ length: 6 }, (_, index) => <ReleaseCardSkeleton key={index} />)}
        </div>
      ) : spotifyUnavailable ? (
        <SpotifyDisclaimer feature="Release Radar" />
      ) : error ? (
        <ReleaseErrorState error={error} onRetry={() => void loadCatalog()} />
      ) : releases.length === 0 ? (
        <ReleaseEmptyState days={days} weeks={weeks} />
      ) : visible.length === 0 ? (
        <EmptyState
          icon={SearchX}
          title="No matching releases"
          description="Try another release title or artist name."
          secondaryLabel="Clear search"
          onSecondary={() => updateSearch('')}
        />
      ) : (
        <>
          {isSearching && (
            <p className="music-match-count" role="status">
              {matches.length} matching {matches.length === 1 ? 'release' : 'releases'}
            </p>
          )}
          {weeks > 0 ? (
            <div className="release-weeks">
              {groupReleasesByWeek(visible).map(([week, items], index) => {
                const expanded = visibleWeeks[week] ?? (isSearching || index === 0)
                const panelId = `music-week-${week}`
                return (
                  <section key={week} className="release-week">
                    <h2>
                      <ActionButton
                        type="button"
                        variant="ghost"
                        className="release-week-toggle"
                        aria-controls={panelId}
                        aria-expanded={expanded}
                        onClick={() => setVisibleWeeks(current => ({ ...current, [week]: !expanded }))}
                      >
                        {expanded ? <ChevronDown aria-hidden="true" /> : <ChevronRight aria-hidden="true" />}
                        <span className="release-week-date">{formatWeekLabel(week)}</span>
                        <span className="release-week-count">{items.length} {items.length === 1 ? 'release' : 'releases'}</span>
                      </ActionButton>
                    </h2>
                    <div id={panelId} hidden={!expanded}>
                      {expanded && (
                        <div className="release-grid">
                          {items.map(release => <ReleaseCard key={release.id} release={release} linkArtist />)}
                        </div>
                      )}
                    </div>
                  </section>
                )
              })}
            </div>
          ) : (
            <div className="release-grid">
              {visible.map(release => <ReleaseCard key={release.id} release={release} linkArtist />)}
            </div>
          )}

          {!isSearching && (
            <div className="music-pagination">
              <p>Showing {visible.length} of {releases.length} releases</p>
              {hasMore && (
                <ActionButton type="button" onClick={handleLoadMore} disabled={isRefreshing}>
                  Load More Releases
                </ActionButton>
              )}
            </div>
          )}
        </>
      )}
    </>
  )
}
