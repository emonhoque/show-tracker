'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { addDays, format, parseISO, startOfWeek, subWeeks } from 'date-fns'
import { ChevronDown, ChevronRight, SearchX } from 'lucide-react'
import { failureText } from '@/lib/failure-text'
import { useAddressChoices } from '@/lib/hooks/use-address-choices'
import { useStartAddress } from '@/lib/hooks/use-start-address'
import { useReturnedScroll, useReturnMemory } from '@/lib/navigation-history'
import { AddArtistModal } from '@/components/AddArtistModal'
import { ReleaseCard } from '@/components/ReleaseCard'
import { ReleaseCardSkeleton } from '@/components/ReleaseCardSkeleton'
import { Skeleton } from '@/components/ui/skeleton'
import { ReleaseEmptyState } from '@/components/ReleaseEmptyState'
import { ReleaseErrorState } from '@/components/ReleaseErrorState'
import { MusicToolbar } from '@/components/MusicToolbar'
import { SpotifyDisclaimer } from '@/components/SpotifyDisclaimer'
import { TrackedArtistsView } from '@/components/TrackedArtistsView'
import { ActionButton } from '@/components/ui/button'
import { PageTitleBar } from '@/components/ui/page-title-bar'
import { EmptyState } from '@/components/ui/state-panel'
import { Tabs, TabsContent } from '@/components/ui/tabs'
import { useToast } from '@/components/ui/toast'
import { answerKeeper, useFirstAnswer } from '@/lib/page-answers'
import { catalogPageUrl, getReleaseArtistNames, normalizeReleaseSearch, readReleaseCatalog, type CatalogPage } from '@/lib/release-catalog'
import type { Artist, Release } from '@/lib/types'
import { useInfiniteScroll } from '@/lib/useInfiniteScroll'

interface ReleasesFeedProps {
  limit?: number
  days?: number
  weeks?: number
  rangeLabel?: string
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
  if (week === format(thisWeek, 'yyyy-MM-dd')) return 'This week'
  if (week === format(subWeeks(thisWeek, 1), 'yyyy-MM-dd')) return 'Last week'
  const start = parseISO(week)
  return `${format(start, 'MMM d')} – ${format(addDays(start, 6), 'MMM d')}`
}

const viewOf = (address: URLSearchParams) => (address.get('tab') === 'artists' ? 'artists' as const : 'releases' as const)

/** What the Music page puts back when the member returns to it with Back. */
interface MusicMemory {
  view: 'releases' | 'artists'
  search: string
  artistsSearch: string
  page: number
  browseWeeks: Record<string, boolean>
  searchWeeks: Record<string, boolean>
}

export function ReleasesFeed({ limit = 50, days = 30, weeks = 0, rangeLabel }: ReleasesFeedProps) {
  // Back returns to the same tab, search, pages and open weeks (lib/navigation-history.ts).
  const memory = useReturnMemory('music')
  const remembered = (memory.get('music') ?? {}) as Partial<MusicMemory>
  const address = useStartAddress()
  const [view, setView] = useState<'releases' | 'artists'>(() => remembered.view ?? viewOf(address()))
  useAddressChoices({ tab: view === 'artists' ? 'artists' : null }, (now) => setView(viewOf(now)))
  const [addArtistOpen, setAddArtistOpen] = useState(false)

  const firstPage = useFirstAnswer<CatalogPage>(catalogPageUrl({ days, weeks }))
  // The newest releases are on that page, so the list opens with them while any older pages are read; a search that came back with the
  // member waits for all of them.
  const [first] = useState(() => {
    const whole = firstPage?.data.pagination.hasNext === false
    return { page: firstPage && (whole || !remembered.search) ? firstPage.data : null, whole, current: firstPage?.current === true }
  })
  const [releases, setReleases] = useState<Release[]>(first.page?.releases ?? [])
  /** How many there are while only the first page is here; null once the list is whole. */
  const [expected, setExpected] = useState<number | null>(first.whole ? null : first.page?.pagination.total ?? null)
  const partial = useRef(!first.whole)
  const [page, setPage] = useState(remembered.page ?? 1)
  // The first load after a return keeps the remembered page; every later one starts at the first.
  const keepPage = useRef(remembered.page !== undefined)
  const [isLoading, setIsLoading] = useState(!first.page)
  const [activeRefreshes, setActiveRefreshes] = useState(0)
  const [error, setError] = useState<string | null>(null)
  const [spotifyUnavailable, setSpotifyUnavailable] = useState(false)
  const [search, setSearch] = useState(remembered.search ?? '')
  const [browseWeeks, setBrowseWeeks] = useState<Record<string, boolean>>(remembered.browseWeeks ?? {})
  const [searchWeeks, setSearchWeeks] = useState<Record<string, boolean>>(remembered.searchWeeks ?? {})
  const requestRef = useRef<AbortController | null>(null)

  const [artists, setArtists] = useState<Artist[]>([])
  const [artistsLoaded, setArtistsLoaded] = useState(false)
  const [artistsLoading, setArtistsLoading] = useState(true)
  const [artistsError, setArtistsError] = useState<string | null>(null)
  const [artistsSearch, setArtistsSearch] = useState(remembered.artistsSearch ?? '')
  const artistsRequestRef = useRef<AbortController | null>(null)
  const artistsSearchInputRef = useRef<HTMLInputElement | null>(null)

  useEffect(() => {
    memory.set('music', { view, search, artistsSearch, page, browseWeeks, searchWeeks } satisfies MusicMemory)
  }, [memory, view, search, artistsSearch, page, browseWeeks, searchWeeks])
  useReturnedScroll(memory, view === 'releases' ? !isLoading : !artistsLoading)

  const { showToast } = useToast()
  const isRefreshing = activeRefreshes > 0
  const query = normalizeReleaseSearch(search)
  const isSearching = query.length > 0

  const loadCatalog = useCallback(async (showLoading = true, given: CatalogPage | null = null) => {
    requestRef.current?.abort()
    const request = new AbortController()
    requestRef.current = request
    setIsLoading(showLoading)
    setError(null)
    setSpotifyUnavailable(false)

    try {
      const result = await readReleaseCatalog({ days, weeks }, request.signal, answerKeeper, given)
      if (request.signal.aborted) return
      if (result.changed || showLoading || partial.current) setReleases(result.releases)
      partial.current = false
      setExpected(null)
      setSpotifyUnavailable(result.unavailable)
      if (keepPage.current) keepPage.current = false
      else setPage(1)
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

  const loadArtists = useCallback(async () => {
    artistsRequestRef.current?.abort()
    const request = new AbortController()
    artistsRequestRef.current = request
    setArtistsLoading(true)
    setArtistsError(null)

    try {
      const response = await fetch('/api/artists', { signal: request.signal })
      if (!response.ok) throw new Error('Could not load artists')
      const data = await response.json()
      if (request.signal.aborted) return
      setArtists(Array.isArray(data) ? data : [])
      setArtistsLoaded(true)
    } catch (cause) {
      if (request.signal.aborted) return
      console.error('Error fetching artists:', cause)
      setArtistsError('Could not load artists')
    } finally {
      if (artistsRequestRef.current === request) {
        artistsRequestRef.current = null
        setArtistsLoading(false)
      }
    }
  }, [])

  // The catalogue's first page came with the page (then only the rest is read), or was kept from the last visit (then all of it is).
  const opened = useRef(false)
  useEffect(() => {
    let disposed = false
    queueMicrotask(() => {
      if (disposed) return
      const opening = !opened.current
      const known = opening && first.page !== null
      opened.current = true
      if (known && first.current && first.whole) keepPage.current = false
      else void loadCatalog(!known, opening && first.current ? first.page : null)
    })
    return () => {
      disposed = true
      requestRef.current?.abort()
      requestRef.current = null
      artistsRequestRef.current?.abort()
      artistsRequestRef.current = null
    }
  }, [loadCatalog, first])

  // The artist list is read when the Artists tab is first shown (not for every visit to Music), or when there is nothing new and the
  // empty page has to know whether anybody is tracked; adding an artist reloads it.
  const nothingNew = !isLoading && !error && releases.length === 0
  useEffect(() => {
    if ((view !== 'artists' && !nothingNew) || artistsLoaded) return
    const timer = window.setTimeout(() => { void loadArtists() }, 0)
    return () => window.clearTimeout(timer)
  }, [view, nothingNew, artistsLoaded, loadArtists])

  const refreshFromSpotify = async (announce: boolean) => {
    setActiveRefreshes(count => count + 1)
    try {
      const response = await fetch('/api/releases', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      })
      // Spotify is asked at most once per cooldown, so a second press is an answer and not a failure.
      if (response.status === 429) {
        if (announce) {
          const limited = await response.json().catch(() => null) as { retryAfterSeconds?: number } | null
          const minutes = Math.max(1, Math.ceil((limited?.retryAfterSeconds ?? 60) / 60))
          showToast({
            title: 'Already up to date',
            description: `Releases were refreshed recently. Try again in ${minutes} ${minutes === 1 ? 'minute' : 'minutes'}.`,
            type: 'info',
            duration: 4000,
          })
        }
        return
      }
      if (!response.ok) {
        const message = response.status === 503
          ? 'Spotify is not configured'
          : 'Could not refresh releases from Spotify'
        throw new Error(message)
      }
      // A 200 can still carry per-artist failures (the route checks artists one by one), so read the
      // summary instead of announcing success for a refresh in which Spotify rejected some or all of them.
      const summary = await response.json().catch(() => null) as { totalArtists?: number; stoppedEarly?: boolean; results?: { status?: string }[] } | null
      const failed = summary?.results?.filter(result => result.status === 'error').length ?? 0
      const checked = summary?.totalArtists ?? 0
      if (announce) {
        if (failed > 0 && failed >= checked) {
          showToast({
            title: 'Refresh failed',
            description: 'Spotify could not be checked for any artist. The releases shown are from the last successful refresh.',
            type: 'error',
            duration: 4000,
          })
        } else if (summary?.stoppedEarly) {
          showToast({
            title: 'Refresh stopped early',
            description: 'Spotify stopped answering, so some artists were not checked. Try again shortly.',
            type: 'info',
            duration: 4000,
          })
        } else if (failed > 0) {
          showToast({
            title: 'Refresh partly complete',
            description: `${failed} of ${checked} artists could not be checked. The rest were refreshed.`,
            type: 'info',
            duration: 4000,
          })
        } else {
          showToast({
            title: 'Refresh complete',
            description: 'Releases were refreshed from Spotify.',
            type: 'success',
            duration: 3000,
          })
        }
      }
    } catch (cause) {
      console.error('Error refreshing releases from Spotify:', cause)
      if (announce) {
        showToast({
          title: 'Refresh failed',
          description: failureText(cause, 'Could not refresh releases from Spotify'),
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
  // A week's count is all of that week's releases, also while only part of them has been paged in (DR-467).
  const weekTotals = new Map(groupReleasesByWeek(isSearching ? matches : releases).map(([week, items]) => [week, items.length]))
  const totalPages = Math.ceil(releases.length / limit)
  const hasMore = !isSearching && !error && !isLoading && page < totalPages
  const handleLoadMore = useCallback(() => {
    setPage(current => Math.min(current + 1, totalPages))
  }, [totalPages])

  useInfiniteScroll({
    hasMore: view === 'releases' && hasMore,
    isLoading: isRefreshing,
    onLoadMore: handleLoadMore,
  })

  const updateSearch = (value: string) => {
    setSearch(value)
    setSearchWeeks({})
  }

  const visibleWeeks = isSearching ? searchWeeks : browseWeeks
  const setVisibleWeeks = isSearching ? setSearchWeeks : setBrowseWeeks
  const releaseRange = rangeLabel ?? (weeks > 0 ? `${weeks} ${weeks === 1 ? 'week' : 'weeks'}` : `${days} days`)

  return (
    <>
      <PageTitleBar
        title="Music"
        actions={
          <AddArtistModal
            open={addArtistOpen}
            onOpenChange={setAddArtistOpen}
            onArtistAdded={() => {
              void loadArtists()
              void refreshFromSpotify(false)
            }}
          />
        }
      />

      <Tabs
        value={view}
        onValueChange={(next) => {
          const nextView = next === 'artists' ? 'artists' : 'releases'
          setView(nextView)
          if (nextView === 'artists') setArtistsSearch('')
        }}
      >
        <MusicToolbar
          view={view}
          artistCount={artistsLoaded ? artists.length : null}
          refreshing={isRefreshing}
          refreshDisabled={isLoading || isRefreshing}
          onRefresh={() => void refreshFromSpotify(true)}
          search={view === 'releases' ? search : artistsSearch}
          onSearchChange={view === 'releases' ? updateSearch : setArtistsSearch}
          rangeLabel={view === 'releases' ? `Last ${releaseRange}` : 'Tracked for the whole group'}
          searchInputRef={view === 'artists' ? artistsSearchInputRef : undefined}
        />

        <TabsContent value="releases">
          {isLoading ? (
            <div className="release-weeks release-tiles" role="status">
              {weeks > 0 && <Skeleton aria-hidden="true" className="h-11 w-48 rounded-control" />}
              <div className="release-grid">
                <span className="sr-only">Loading releases</span>
                {Array.from({ length: 6 }, (_, index) => <ReleaseCardSkeleton key={index} layout="tile" />)}
              </div>
            </div>
          ) : spotifyUnavailable ? (
            <SpotifyDisclaimer feature="Release Radar" />
          ) : error ? (
            <ReleaseErrorState error={error} onRetry={() => void loadCatalog()} />
          ) : releases.length === 0 ? (
            <ReleaseEmptyState range={releaseRange} tracking={artistsLoaded && artists.length === 0 ? 'none' : 'some'} />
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
                <div className="release-weeks release-tiles">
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
                            <span className="release-week-count">{weekTotals.get(week)} {weekTotals.get(week) === 1 ? 'release' : 'releases'}</span>
                          </ActionButton>
                        </h2>
                        <div id={panelId} hidden={!expanded}>
                          {expanded && (
                            <div className="release-grid">
                              {items.map(release => <ReleaseCard key={release.id} release={release} layout="tile" />)}
                            </div>
                          )}
                        </div>
                      </section>
                    )
                  })}
                </div>
              ) : (
                <div className="release-tiles">
                  <div className="release-grid">
                    {visible.map(release => <ReleaseCard key={release.id} release={release} layout="tile" />)}
                  </div>
                </div>
              )}

              {!isSearching && (
                <div className="music-pagination">
                  <p>Showing {visible.length} of {expected ?? releases.length} releases</p>
                  {hasMore && (
                    <ActionButton type="button" onClick={handleLoadMore} disabled={isRefreshing}>
                      Load more releases
                    </ActionButton>
                  )}
                </div>
              )}
            </>
          )}
        </TabsContent>

        <TabsContent value="artists">
          <TrackedArtistsView
            artists={artists}
            loading={artistsLoading}
            error={artistsError}
            search={artistsSearch}
            onRetry={() => void loadArtists()}
            onClearSearch={() => setArtistsSearch('')}
            onAddArtist={() => setAddArtistOpen(true)}
            onArtistRemoved={(artistId) => {
              setArtists(prev => prev.filter(a => a.id !== artistId))
              void loadCatalog(false)
            }}
            searchInputRef={artistsSearchInputRef}
          />
        </TabsContent>
      </Tabs>
    </>
  )
}
