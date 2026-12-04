'use client'

import { useState, useEffect, useCallback, useRef } from 'react'
import { ListFilter, Plus, X } from 'lucide-react'
import { ActionButton, Button } from '@/components/ui/button'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { ShowCard } from '@/components/ShowCard'
import { ShowCardSkeleton } from '@/components/ShowCardSkeleton'
import { AddShowModal } from '@/components/AddShowModal'
import { EditShowModal } from '@/components/EditShowModal'
import { DeleteConfirmDialog } from '@/components/DeleteConfirmDialog'
import { AddMerchModal } from '@/components/AddMerchModal'
import { PWAFeatures } from '@/components/PWAFeatures'
import { RSVPFilter } from '@/components/RSVPFilter'
import { Show, RSVPSummary } from '@/lib/types'
import { useInfiniteScroll } from '@/lib/useInfiniteScroll'
import { useToast } from '@/components/ui/toast'
import { useRouter } from 'next/navigation'
import { useIsClient, useIsOnline } from '@/lib/hooks/browser-state'
import './shows.css'

const emptyRsvps: RSVPSummary = { going: [], maybe: [], not_going: [] }

interface Profile {
  id: string
  display_name: string
  avatar_url: string | null
  is_admin: boolean
}

export default function ShowsPage() {
  const router = useRouter()
  const mounted = useIsClient()
  const [profile, setProfile] = useState<Profile | null>(null)
  const [upcomingShows, setUpcomingShows] = useState<Show[]>([])
  const [pastShows, setPastShows] = useState<Show[]>([])
  const [rsvpsData, setRsvpsData] = useState<Record<string, RSVPSummary>>({})
  const [selectedStatusFilters, setSelectedStatusFilters] = useState<Set<string>>(new Set(['all']))
  const [selectedPeopleFilters, setSelectedPeopleFilters] = useState<Set<string>>(new Set(['all']))
  const [availableAttendees, setAvailableAttendees] = useState<string[]>([])
  const [filteredUpcomingShows, setFilteredUpcomingShows] = useState<Show[]>([])
  const [pastShowsPagination, setPastShowsPagination] = useState({
    page: 1,
    limit: 20,
    total: 0,
    totalPages: 0,
    hasNext: false,
    hasPrev: false
  })
  const [showAddModal, setShowAddModal] = useState(false)
  const [showEditModal, setShowEditModal] = useState(false)
  const [showDeleteDialog, setShowDeleteDialog] = useState(false)
  const [editingShow, setEditingShow] = useState<Show | null>(null)
  const [deletingShowId, setDeletingShowId] = useState<string | null>(null)
  const [deletingShowTitle, setDeletingShowTitle] = useState<string>('')
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState<'initial' | 'more' | null>(null)
  const activeRequest = useRef<AbortController | null>(null)
  const [loadingMore, setLoadingMore] = useState(false)
  const isOffline = !useIsOnline()
  const [cacheVersion, setCacheVersion] = useState(0)

  const [upcomingSearchQuery, setUpcomingSearchQuery] = useState('')
  const [pastSearchQuery, setPastSearchQuery] = useState('')
  const [activeTab, setActiveTab] = useState<'upcoming' | 'past'>('upcoming')
  const [filtersOpen, setFiltersOpen] = useState(false)
  const [myRsvpFilter, setMyRsvpFilter] = useState('all')
  const [upcomingSort, setUpcomingSort] = useState<'soonest' | 'latest'>('soonest')
  const [pastSort, setPastSort] = useState<'soonest' | 'latest'>('latest')
  const [isCompact, setIsCompact] = useState(false)

  // Merch modal state (Add Merch from Show)
  const [showMerchModal, setShowMerchModal] = useState(false)
  const [merchShowId, setMerchShowId] = useState<string | null>(null)
  const [merchShowTitle, setMerchShowTitle] = useState<string | null>(null)
  const [merchShowArtist, setMerchShowArtist] = useState<string | null>(null)
  const [merchShowArtistSpotifyId, setMerchShowArtistSpotifyId] = useState<string | null>(null)

  // Hydrate the compact-view preference from its cookie on mount.
  useEffect(() => {
    queueMicrotask(() => {
      const compactMatch = document.cookie.match(/(?:^|;\s*)showCardCompact=([^;]+)/)
      if (compactMatch) setIsCompact(compactMatch[1] === 'true')
    })
  }, [])

  // Identity comes from the authenticated session, never localStorage
  // (P1-APP-10). proxy.ts already redirects an unauthenticated request to
  // /auth/login before this page is served; this fetch also covers a
  // session that expires after the page has loaded.
  useEffect(() => {
    let cancelled = false
    fetch('/api/profile', { headers: { 'Cache-Control': 'no-cache' } })
      .then(async (response) => {
        if (cancelled) return
        if (response.status === 401) {
          router.push('/auth/login')
          return
        }
        if (response.ok) {
          setProfile(await response.json())
        }
      })
      .catch((error) => console.error('Error loading profile:', error))
    return () => {
      cancelled = true
    }
  }, [router])

  const { showToast } = useToast()

  const fetchShows = useCallback(async (pastPage: number = 1, isLoadMore: boolean = false) => {
    if (isLoadMore && activeRequest.current) return
    activeRequest.current?.abort()
    const request = new AbortController()
    activeRequest.current = request
    const { signal } = request
    setLoadError(null)
    if (isLoadMore) {
      setLoadingMore(true)
    } else {
      setLoadingMore(false)
      setLoading(true)
    }
    
    try {
      // Fetch upcoming shows (now includes RSVPs) - only on initial load
      if (!isLoadMore) {
        const upcomingResponse = await fetch(`/api/shows/upcoming?v=${cacheVersion}`, {
          headers: { 'Cache-Control': 'no-cache' }, signal,
        })
        if (upcomingResponse.ok) {
          const upcomingData = await upcomingResponse.json()
          if (signal.aborted) return
          if (Array.isArray(upcomingData)) {
            setUpcomingShows(upcomingData)
            
            // Extract RSVPs from shows and attendees
            const newRsvpsData: Record<string, RSVPSummary> = {}
            const attendees = new Set<string>()
            
            upcomingData.forEach((show: Show & { rsvps?: RSVPSummary }) => {
              if (show.rsvps) {
                newRsvpsData[show.id] = show.rsvps
                
                // Extract attendees from RSVPs
                show.rsvps.going?.forEach(name => attendees.add(name))
                show.rsvps.maybe?.forEach(name => attendees.add(name))
                show.rsvps.not_going?.forEach(name => attendees.add(name))
              }
            })
            
            setRsvpsData(prev => ({ ...prev, ...newRsvpsData }))
            setAvailableAttendees(Array.from(attendees).sort())
          } else {
            throw new Error('Invalid upcoming shows response')
          }
        } else {
          throw new Error('Could not load upcoming shows')
        }
      }

      // Fetch past shows with pagination
      const pastResponse = await fetch(`/api/shows/past?page=${pastPage}&limit=20&sort=${pastSort}&v=${cacheVersion}`, {
        headers: { 'Cache-Control': 'no-cache' }, signal,
      })
      if (pastResponse.ok) {
        const pastData = await pastResponse.json()
        if (signal.aborted) return
        if (pastData && Array.isArray(pastData.shows)) {
          if (isLoadMore) {
            // Append new shows to existing ones, filtering out duplicates
            setPastShows(prev => {
              const existingIds = new Set(prev.map((show: Show) => show.id))
              const newShows = pastData.shows.filter((show: Show) => !existingIds.has(show.id))
              return [...prev, ...newShows]
            })
          } else {
            // Replace shows on initial load
            setPastShows(pastData.shows)
          }
          setPastShowsPagination(pastData.pagination)
          
          // Extract RSVPs from shows
          const newRsvpsData: Record<string, RSVPSummary> = {}
          pastData.shows.forEach((show: Show & { rsvps?: RSVPSummary }) => {
            if (show.rsvps) {
              newRsvpsData[show.id] = show.rsvps
            }
          })
          setRsvpsData(prev => ({ ...prev, ...newRsvpsData }))
        } else {
          throw new Error('Invalid past shows response')
        }
      } else {
        throw new Error('Could not load past shows')
      }
    } catch (error) {
      if (!signal.aborted) {
        console.error('Error fetching shows:', error)
        setLoadError(isLoadMore ? 'more' : 'initial')
      }
    } finally {
      if (activeRequest.current === request) {
        activeRequest.current = null
        setLoadingMore(false)
        setLoading(false)
      }
    }
  }, [cacheVersion, pastSort])

  // Fetch shows once the session's profile has loaded
  useEffect(() => {
    if (!profile) return
    let active = true
    queueMicrotask(() => {
      if (active) void fetchShows()
    })
    return () => {
      active = false
      activeRequest.current?.abort()
    }
  }, [profile, fetchShows])

  // Scroll to show if URL has a hash (e.g., #show-123)
  useEffect(() => {
    if (loading) return
    function followShowLink() {
      const hash = window.location.hash
      if (!hash.startsWith('#show-')) return
      const id = hash.slice(6)
      if (pastShows.some(show => show.id === id)) setActiveTab('past')
      else if (upcomingShows.some(show => show.id === id)) setActiveTab('upcoming')
      requestAnimationFrame(() => {
        document.getElementById(hash.slice(1))?.scrollIntoView({ block: 'center' })
      })
    }
    const pending = requestAnimationFrame(followShowLink)
    window.addEventListener('hashchange', followShowLink)
    return () => {
      cancelAnimationFrame(pending)
      window.removeEventListener('hashchange', followShowLink)
    }
  }, [loading, upcomingShows, pastShows])

  // Apply filters to upcoming shows
  useEffect(() => {
    queueMicrotask(() => {
    if (selectedStatusFilters.has('all') && selectedPeopleFilters.has('all')) {
      setFilteredUpcomingShows(upcomingShows)
      return
    }

    const filtered = upcomingShows.filter(show => {
      const rsvps = rsvpsData[show.id]
      if (!rsvps) return false

      // If both groups have "all" selected, show all shows
      if (selectedStatusFilters.has('all') && selectedPeopleFilters.has('all')) {
        return true
      }

      // If only status has "all", check people filters
      if (selectedStatusFilters.has('all')) {
        return selectedPeopleFilters.has('all') ||
          Array.from(selectedPeopleFilters).some(person => {
            return rsvps.going?.includes(person) || 
                   rsvps.maybe?.includes(person) ||
                   rsvps.not_going?.includes(person)
          })
      }

      // If only people has "all", check status filters
      if (selectedPeopleFilters.has('all')) {
        return Array.from(selectedStatusFilters).some(status => {
          if (status === 'going') {
            return rsvps.going && rsvps.going.length > 0
          } else if (status === 'maybe') {
            return rsvps.maybe && rsvps.maybe.length > 0
          } else if (status === 'not_going') {
            return rsvps.not_going && rsvps.not_going.length > 0
          }
          return false
        })
      }

      // Both groups have specific selections - check if ALL selected people have the selected statuses
      return Array.from(selectedPeopleFilters).every(person => {
        return Array.from(selectedStatusFilters).some(status => {
          if (status === 'going') {
            return rsvps.going?.includes(person)
          } else if (status === 'maybe') {
            return rsvps.maybe?.includes(person)
          } else if (status === 'not_going') {
            return rsvps.not_going?.includes(person)
          }
          return false
        })
      })
    })
    
    setFilteredUpcomingShows(filtered)
    })
  }, [selectedStatusFilters, selectedPeopleFilters, upcomingShows, rsvpsData])

  // Filter functions
  const handleStatusFilterToggle = (filter: string) => {
    setSelectedStatusFilters(prev => {
      const newFilters = new Set(prev)
      
      if (filter === 'all') {
        return new Set(['all'])
      } else {
        newFilters.delete('all')
        
        if (newFilters.has(filter)) {
          newFilters.delete(filter)
          if (newFilters.size === 0) {
            return new Set(['all'])
          }
        } else {
          newFilters.add(filter)
        }
      }
      
      return newFilters
    })
  }

  const handlePeopleFilterToggle = (filter: string) => {
    setSelectedPeopleFilters(prev => {
      const newFilters = new Set(prev)
      
      if (filter === 'all') {
        return new Set(['all'])
      } else {
        newFilters.delete('all')
        
        if (newFilters.has(filter)) {
          newFilters.delete(filter)
          if (newFilters.size === 0) {
            return new Set(['all'])
          }
        } else {
          newFilters.add(filter)
        }
      }
      
      return newFilters
    })
  }

  const handleClearAllFilters = () => {
    setSelectedStatusFilters(new Set(['all']))
    setSelectedPeopleFilters(new Set(['all']))
  }

  const changeDensity = (next: boolean) => {
    setIsCompact(next)
    document.cookie = `showCardCompact=${next}; path=/; max-age=${365 * 24 * 3600}`
  }

  const filterBySearch = (shows: Show[], query: string): Show[] => {
    if (!query.trim()) return shows
    const q = query.toLowerCase()
    return shows.filter(show =>
      show.title.toLowerCase().includes(q) ||
      show.city.toLowerCase().includes(q) ||
      show.venue.toLowerCase().includes(q) ||
      show.show_artists?.some(a => a.artist.toLowerCase().includes(q))
    )
  }

  const handleShowAdded = async () => {
    // Show success toast
    showToast({
      title: 'Show Created',
      description: 'Your new show has been added successfully!',
      type: 'success',
      duration: 4000
    })
    
    // Invalidate cache and refresh data
    setCacheVersion(prev => prev + 1)
  }


  const loadMorePastShows = useCallback(() => {
    if (pastShowsPagination.hasNext && !loadingMore) {
      fetchShows(pastShowsPagination.page + 1, true)
    }
  }, [pastShowsPagination.hasNext, pastShowsPagination.page, loadingMore, fetchShows])

  // Infinite scroll for past shows
  const { sentinelRef } = useInfiniteScroll({
    hasMore: activeTab === 'past' && pastShowsPagination.hasNext && !loadError,
    isLoading: loading || loadingMore,
    onLoadMore: loadMorePastShows
  })

  const handleEditShow = (show: Show) => {
    setEditingShow(show)
    setShowEditModal(true)
  }

  const handleShowUpdated = async () => {
    // Show success toast
    showToast({
      title: 'Show Updated',
      description: 'Your show has been updated successfully!',
      type: 'success',
      duration: 4000
    })
    
    // Invalidate cache and refresh data
    setCacheVersion(prev => prev + 1)
    setShowEditModal(false)
    setEditingShow(null)
  }

  const updateRSVPs = async (showId: string, status: Show['myStatus']) => {
    const updateStatus = (shows: Show[]) => shows.map(show => show.id === showId ? { ...show, myStatus: status } : show)
    setUpcomingShows(updateStatus)
    setPastShows(updateStatus)
    try {
      const response = await fetch(`/api/rsvps/${showId}`, {
        headers: {
          'Cache-Control': 'no-cache'
        }
      })
      if (response.ok) {
        const data = await response.json()
        setRsvpsData(prev => ({ ...prev, [showId]: data }))
      }
    } catch (error) {
      console.error(`Error updating RSVPs for show ${showId}:`, error)
    }
  }

  const handleDeleteShow = (showId: string) => {
    const show = [...upcomingShows, ...pastShows].find(s => s.id === showId)
    if (show) {
      setDeletingShowId(showId)
      setDeletingShowTitle(show.title)
      setShowDeleteDialog(true)
    }
  }

  const handleDuplicateShow = async (duplicatedShow: Show) => {
    // Add the duplicated show to the upcoming shows list
    setUpcomingShows(prev => [duplicatedShow, ...prev])
    
    // Update filtered shows if they exist
    if (filteredUpcomingShows.length > 0) {
      setFilteredUpcomingShows(prev => [duplicatedShow, ...prev])
    }
    
    // Show success toast
    showToast({
      title: 'Show Duplicated',
      description: `"${duplicatedShow.title}" has been duplicated successfully!`,
      type: 'success',
      duration: 4000
    })
  }

  const handleAddMerchFromShow = (show: Show) => {
    setMerchShowId(show.id)
    setMerchShowTitle(show.title)
    // Pre-fill with the headliner artist name if available
    const headliner = show.show_artists?.find(a => a.position === 'Headliner')
    const prefillArtistData = headliner || show.show_artists?.[0]
    setMerchShowArtist(prefillArtistData?.artist || '')
    setMerchShowArtistSpotifyId(prefillArtistData?.spotify_id || null)
    setShowMerchModal(true)
  }

  const confirmDeleteShow = async () => {
    if (!deletingShowId) return

    try {
      const response = await fetch(`/api/shows/${deletingShowId}`, {
        method: 'DELETE'
      })

      if (!response.ok) {
        const errorData = await response.json()
        showToast({
          title: 'Delete Failed',
          description: errorData.error || 'Failed to delete show',
          type: 'error',
          duration: 5000
        })
        return
      }

      // Show success toast
      showToast({
        title: 'Show Deleted',
        description: 'The show has been deleted successfully!',
        type: 'success',
        duration: 4000
      })

      // Invalidate cache and refresh shows
      setCacheVersion(prev => prev + 1)
      setShowDeleteDialog(false)
      setDeletingShowId(null)
      setDeletingShowTitle('')
    } catch (error) {
      console.error('Error deleting show:', error)
      showToast({
        title: 'Delete Failed',
        description: 'Failed to delete show',
        type: 'error',
        duration: 5000
      })
    }
  }


  // Show loading state until component is mounted and the session's
  // profile has loaded (proxy.ts already gates unauthenticated requests
  // to this route before it's served)
  if (!mounted || !profile) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-background">
        <div className="text-center">
          <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-foreground mx-auto"></div>
          <p className="mt-2 text-muted-foreground">Loading...</p>
        </div>
      </div>
    )
  }

  const viewingPast = activeTab === 'past'
  const searchQuery = viewingPast ? pastSearchQuery : upcomingSearchQuery
  const sort = viewingPast ? pastSort : upcomingSort
  const setSearchQuery = viewingPast ? setPastSearchQuery : setUpcomingSearchQuery
  const shows = viewingPast ? pastShows : filteredUpcomingShows
  const displayShows = filterBySearch(shows, searchQuery).filter(show =>
    myRsvpFilter === 'all' || (myRsvpFilter === 'none' ? !show.myStatus : show.myStatus === myRsvpFilter),
  )
  if (!viewingPast) {
    displayShows.sort((a, b) => (Date.parse(a.date_time) - Date.parse(b.date_time)) * (sort === 'soonest' ? 1 : -1))
  }
  const hasGroupFilters = !selectedStatusFilters.has('all') || !selectedPeopleFilters.has('all')
  const filtersActive = myRsvpFilter !== 'all' || (!viewingPast && hasGroupFilters)

  return (
    <main className="show-page">
      <header className="shows-heading app-page-header">
        <h1 className="text-2xl font-label">Shows</h1>
        <Button type="button" onClick={() => setShowAddModal(true)}><Plus aria-hidden="true" />Add Show</Button>
      </header>
      {isOffline && <p role="status" className="mb-3 text-sm text-rsvp-maybe">You’re offline. Some features may be unavailable.</p>}

      <Tabs value={activeTab} onValueChange={(value) => setActiveTab(value === 'past' ? 'past' : 'upcoming')}>
        <div className="show-toolbar">
          <TabsList className="show-toolbar-tabs" aria-label="Upcoming or past shows">
            <TabsTrigger value="upcoming">Upcoming</TabsTrigger>
            <TabsTrigger value="past">Past</TabsTrigger>
          </TabsList>
          <ActionButton type="button" className="show-filter-trigger show-filter-trigger-mobile" aria-expanded={filtersOpen}
            aria-controls="show-filters"
            onClick={() => setFiltersOpen(!filtersOpen)}>
            <ListFilter aria-hidden="true" />
            Filters
            {filtersActive && <span className="size-1.5 rounded-full bg-primary" aria-label="Active filters" />}
          </ActionButton>
          <div className="show-search">
            <input type="search" aria-label="Search shows" placeholder="Search shows, artists, venues…"
              value={searchQuery} onChange={(event) => setSearchQuery(event.target.value)} />
            {searchQuery && (
              <button type="button" className="absolute inset-y-0 right-2 grid w-6 place-items-center text-muted-foreground"
                onClick={() => setSearchQuery('')} aria-label="Clear search"><X aria-hidden="true" className="size-4" /></button>
            )}
          </div>
          <div id="show-filters" className="show-filter-panel" data-open={filtersOpen ? '' : undefined}>
            <select aria-label="Filter by your RSVP" value={myRsvpFilter} onChange={(event) => setMyRsvpFilter(event.target.value)}>
              <option value="all">All RSVPs</option>
              <option value="going">Going</option>
              <option value="maybe">Maybe</option>
              <option value="not_going">Not Going</option>
              <option value="none">No response</option>
            </select>
            <select aria-label="Sort shows" value={sort} onChange={(event) => {
              const value = event.target.value === 'latest' ? 'latest' : 'soonest'
              if (viewingPast) setPastSort(value)
              else setUpcomingSort(value)
            }}>
              <option value="soonest">Date: {viewingPast ? 'earliest' : 'soonest'} first</option>
              <option value="latest">Date: latest first</option>
            </select>
            {!viewingPast && (
              <>
                <ActionButton type="button" className="show-filter-trigger show-filter-trigger-desktop"
                  aria-expanded={filtersOpen} aria-controls="show-group-filters" onClick={() => setFiltersOpen(!filtersOpen)}>
                  <ListFilter aria-hidden="true" />
                  Group RSVP
                  {hasGroupFilters && <span className="size-1.5 rounded-full bg-primary" aria-label="Active group filters" />}
                </ActionButton>
                <div className="shows-group-panel" id="show-group-filters" hidden={!filtersOpen}>
                  <RSVPFilter
                    selectedStatusFilters={selectedStatusFilters}
                    selectedPeopleFilters={selectedPeopleFilters}
                    availableAttendees={availableAttendees}
                    onStatusFilterToggle={handleStatusFilterToggle}
                    onPeopleFilterToggle={handlePeopleFilterToggle}
                    onClearAllFilters={handleClearAllFilters}
                  />
                </div>
              </>
            )}
          </div>
          <div className="show-density" role="group" aria-label="Show layout">
            <button type="button" aria-pressed={!isCompact} onClick={() => changeDensity(false)}>Detailed</button>
            <button type="button" aria-pressed={isCompact} onClick={() => changeDensity(true)}>Compact</button>
          </div>
        </div>

        <TabsContent value={activeTab}>
          {loading ? (
            <div className="show-list mt-4" aria-label="Loading shows">
              {[0, 1, 2].map(index => <ShowCardSkeleton key={index} compact={isCompact} />)}
            </div>
          ) : loadError ? (
            <div role="alert" className="mt-4 flex items-center gap-3">
              <p className="text-sm text-muted-foreground">Could not load {loadError === 'more' ? 'more shows' : 'shows'}.</p>
              <Button type="button" variant="outline" size="sm"
                onClick={() => void (loadError === 'more' ? loadMorePastShows() : fetchShows())}>Retry</Button>
            </div>
          ) : null}
          {!loading && loadError !== 'initial' && (
            <>
              <p role="status" className="show-result">
                {displayShows.length === 0 ? 'No ' + activeTab + ' shows match your search and filters.'
                  : displayShows.length + ' ' + activeTab + ' show' + (displayShows.length === 1 ? '' : 's')}
              </p>
              <div className="show-list">
                {displayShows.map(show => (
                  <ShowCard key={show.id} show={show} isPast={viewingPast}
                    rsvps={rsvpsData[show.id] ?? emptyRsvps}
                    isAdmin={profile.is_admin}
                    onEdit={handleEditShow}
                    onDelete={handleDeleteShow}
                    onRSVPUpdate={(status) => void updateRSVPs(show.id, status)}
                    onDuplicate={handleDuplicateShow}
                    onAddMerch={viewingPast ? handleAddMerchFromShow : undefined}
                    compact={isCompact}
                  />
                ))}
              </div>
              {viewingPast && (
                <div ref={sentinelRef} className="my-4 flex justify-center">
                  {pastShowsPagination.hasNext && (
                    <Button type="button" variant="outline" onClick={loadMorePastShows} disabled={loadingMore}>
                      {loadingMore ? 'Loading more shows…' : 'Load more shows'}
                    </Button>
                  )}
                </div>
              )}
            </>
          )}
        </TabsContent>
      </Tabs>

      {/* Add Show Modal */}
      <AddShowModal
        open={showAddModal}
        onOpenChange={setShowAddModal}
        onShowAdded={handleShowAdded}
      />

      {/* Edit Show Modal */}
      <EditShowModal
        open={showEditModal}
        onOpenChange={setShowEditModal}
        show={editingShow}
        onShowUpdated={handleShowUpdated}
        isPast={editingShow ? new Date(editingShow.date_time) < new Date() : false}
      />

      {/* Delete Confirmation Dialog */}
      <DeleteConfirmDialog
        open={showDeleteDialog}
        onOpenChange={setShowDeleteDialog}
        showTitle={deletingShowTitle}
        onConfirm={confirmDeleteShow}
      />

      {/* Add Merch from Show Modal */}
      <AddMerchModal
        open={showMerchModal}
        onOpenChange={setShowMerchModal}
        onItemAdded={() => setShowMerchModal(false)}
        prefillShowId={merchShowId || undefined}
        prefillShowTitle={merchShowTitle || undefined}
        prefillArtist={merchShowArtist || undefined}
        prefillArtistSpotifyId={merchShowArtistSpotifyId || undefined}
      />

      {/* PWA Features */}
      <PWAFeatures onRefresh={fetchShows} />
    </main>
  )
}
