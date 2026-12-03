'use client'

import { useState, useEffect, useCallback } from 'react'
import { Search, X, Minimize2, Maximize2 } from 'lucide-react'
import { Input } from '@/components/ui/input'
import { Button } from '@/components/ui/button'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { ShowCard } from '@/components/ShowCard'
import { ShowCardSkeleton } from '@/components/ShowCardSkeleton'
import { AddShowModal } from '@/components/AddShowModal'
import { EditShowModal } from '@/components/EditShowModal'
import { DeleteConfirmDialog } from '@/components/DeleteConfirmDialog'
import { AddMerchModal } from '@/components/AddMerchModal'
import { PWAFeatures } from '@/components/PWAFeatures'
import { RSVPFilter } from '@/components/RSVPFilter'
import { RSVPFilterSkeleton } from '@/components/RSVPFilterSkeleton'
import { ReleasesFeed } from '@/components/ReleasesFeed'
import { Show, RSVPSummary } from '@/lib/types'
import { useInfiniteScroll } from '@/lib/useInfiniteScroll'
import { useToast } from '@/components/ui/toast'
import { PageHeader } from '@/components/PageHeader'
import { useRouter } from 'next/navigation'
import { createSupabaseBrowserClient } from '@/lib/supabase/client'

interface Profile {
  id: string
  display_name: string
  avatar_url: string | null
  is_admin: boolean
}

export default function Home() {
  const router = useRouter()
  const [mounted, setMounted] = useState(false)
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
  const [loading, setLoading] = useState(false)
  const [loadingMore, setLoadingMore] = useState(false)
  const [isOffline, setIsOffline] = useState(false)
  const [cacheVersion, setCacheVersion] = useState(0)

  const [upcomingSearchQuery, setUpcomingSearchQuery] = useState('')
  const [pastSearchQuery, setPastSearchQuery] = useState('')
  const [isCompact, setIsCompact] = useState(false)

  // Merch modal state (Add Merch from Show)
  const [showMerchModal, setShowMerchModal] = useState(false)
  const [merchShowId, setMerchShowId] = useState<string | null>(null)
  const [merchShowTitle, setMerchShowTitle] = useState<string | null>(null)
  const [merchShowArtist, setMerchShowArtist] = useState<string | null>(null)
  const [merchShowArtistSpotifyId, setMerchShowArtistSpotifyId] = useState<string | null>(null)

  // Check if component is mounted on client side
  useEffect(() => {
    setMounted(true)
    const compactMatch = document.cookie.match(/(?:^|;\s*)showCardCompact=([^;]+)/)
    if (compactMatch) setIsCompact(compactMatch[1] === 'true')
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

  // Monitor online/offline status
  useEffect(() => {
    const handleOnline = () => setIsOffline(false)
    const handleOffline = () => setIsOffline(true)
    
    window.addEventListener('online', handleOnline)
    window.addEventListener('offline', handleOffline)
    
    // Check initial status
    setIsOffline(!navigator.onLine)
    
    return () => {
      window.removeEventListener('online', handleOnline)
      window.removeEventListener('offline', handleOffline)
    }
  }, [])

  const fetchShows = useCallback(async (pastPage: number = 1, isLoadMore: boolean = false) => {
    if (isLoadMore) {
      setLoadingMore(true)
    } else {
      setLoading(true)
    }
    
    try {
      // Fetch upcoming shows (now includes RSVPs) - only on initial load
      if (!isLoadMore) {
        const upcomingResponse = await fetch(`/api/shows/upcoming?v=${cacheVersion}`, {
          headers: {
            'Cache-Control': 'no-cache'
          }
        })
        if (upcomingResponse.ok) {
          const upcomingData = await upcomingResponse.json()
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
            console.error('Invalid upcoming shows data format:', upcomingData)
            setUpcomingShows([])
          }
        } else {
          console.error('Failed to fetch upcoming shows:', upcomingResponse.status)
          setUpcomingShows([])
        }
      }

      // Fetch past shows with pagination
      const pastResponse = await fetch(`/api/shows/past?page=${pastPage}&limit=20&v=${cacheVersion}`, {
        headers: {
          'Cache-Control': 'no-cache'
        }
      })
      if (pastResponse.ok) {
        const pastData = await pastResponse.json()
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
          console.error('Invalid past shows data format:', pastData)
          if (!isLoadMore) {
            setPastShows([])
          }
        }
      } else {
        console.error('Failed to fetch past shows:', pastResponse.status)
        if (!isLoadMore) {
          setPastShows([])
        }
      }
    } catch (error) {
      console.error('Error fetching shows:', error)
    } finally {
      if (isLoadMore) {
        setLoadingMore(false)
      } else {
        setLoading(false)
      }
    }
  }, [cacheVersion])

  // Fetch shows once the session's profile has loaded
  useEffect(() => {
    if (profile) {
      fetchShows()
    }
  }, [profile, fetchShows])

  // Scroll to show if URL has a hash (e.g., #show-123)
  useEffect(() => {
    if (!loading && (upcomingShows.length > 0 || pastShows.length > 0)) {
      const hash = window.location.hash
      if (hash && hash.startsWith('#show-')) {
        // Small delay to ensure DOM is rendered
        setTimeout(() => {
          const element = document.querySelector(hash)
          if (element) {
            element.scrollIntoView({ behavior: 'smooth', block: 'center' })
          }
        }, 100)
      }
    }
  }, [loading, upcomingShows.length, pastShows.length])

  // Apply filters to upcoming shows
  useEffect(() => {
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

  const handleToggleCompact = () => {
    const next = !isCompact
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
    // Small delay to ensure database has been updated
    await new Promise(resolve => setTimeout(resolve, 100))
    // Fetch both upcoming and past shows to ensure new show appears
    await fetchShows(pastShowsPagination.page)
  }


  const loadMorePastShows = useCallback(() => {
    if (pastShowsPagination.hasNext && !loadingMore) {
      fetchShows(pastShowsPagination.page + 1, true)
    }
  }, [pastShowsPagination.hasNext, pastShowsPagination.page, loadingMore, fetchShows])

  // Infinite scroll for past shows
  const { sentinelRef } = useInfiniteScroll({
    hasMore: pastShowsPagination.hasNext,
    isLoading: loadingMore,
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
    // Small delay to ensure database has been updated
    await new Promise(resolve => setTimeout(resolve, 100))
    // Fetch both upcoming and past shows to ensure updated show appears
    await fetchShows(pastShowsPagination.page)
    setShowEditModal(false)
    setEditingShow(null)
  }

  const updateRSVPs = async (showId: string) => {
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
      await fetchShows(pastShowsPagination.page)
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

  const handleLogout = async () => {
    const supabase = createSupabaseBrowserClient()
    await supabase.auth.signOut()
    setProfile(null)
    setUpcomingShows([])
    setPastShows([])
    router.push('/auth/login')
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

  return (
    <div className="min-h-screen bg-background">
      <PageHeader
        title="Show Tracker"
        subtitle={`Welcome, ${profile.display_name}`}
        onAddShow={() => setShowAddModal(true)}
        showMyProfile
        showLogout
        onLogout={handleLogout}
        offlineBanner={isOffline}
      />

      {/* Main Content */}
      <main className="max-w-4xl mx-auto p-4">
        <Tabs defaultValue="upcoming" className="w-full">
          <TabsList className="grid w-full grid-cols-3 mb-6">
            <TabsTrigger value="upcoming">Upcoming</TabsTrigger>
            <TabsTrigger value="past">Past</TabsTrigger>
            <TabsTrigger value="releases">Music</TabsTrigger>
          </TabsList>
          
          <TabsContent value="upcoming" className="space-y-4">
            <h2 className="sr-only">Upcoming Shows</h2>

            {/* RSVP Filter */}
            {loading ? (
              <RSVPFilterSkeleton />
            ) : (
              <RSVPFilter
                selectedStatusFilters={selectedStatusFilters}
                selectedPeopleFilters={selectedPeopleFilters}
                availableAttendees={availableAttendees}
                onStatusFilterToggle={handleStatusFilterToggle}
                onPeopleFilterToggle={handlePeopleFilterToggle}
                filteredShowsCount={filteredUpcomingShows.length}
                onClearAllFilters={handleClearAllFilters}
              />
            )}

            {/* Search bar + compact toggle */}
            {!loading && (
              <div className="flex gap-2">
                <div className="relative flex-1">
                  <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground pointer-events-none" />
                  <Input
                    type="text"
                    placeholder="Search by artist, title, city or venue..."
                    value={upcomingSearchQuery}
                    onChange={e => setUpcomingSearchQuery(e.target.value)}
                    className="pl-9 pr-9"
                  />
                  {upcomingSearchQuery && (
                    <button
                      onClick={() => setUpcomingSearchQuery('')}
                      className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground transition-colors"
                      aria-label="Clear search"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  )}
                </div>
                <Button
                  variant="outline"
                  size="icon"
                  onClick={handleToggleCompact}
                  title={isCompact ? 'Switch to expanded view' : 'Switch to compact view'}
                  aria-label={isCompact ? 'Switch to expanded view' : 'Switch to compact view'}
                >
                  {isCompact ? <Maximize2 className="w-4 h-4" /> : <Minimize2 className="w-4 h-4" />}
                </Button>
              </div>
            )}

            {loading ? (
              <>
                <ShowCardSkeleton />
                <ShowCardSkeleton />
                <ShowCardSkeleton />
              </>
            ) : (() => {
              const displayShows = filterBySearch(filteredUpcomingShows, upcomingSearchQuery)
              if (displayShows.length === 0) {
                return (
                  <p className="text-center text-muted-foreground py-8">
                    {upcomingShows.length === 0
                      ? 'No upcoming shows'
                      : upcomingSearchQuery.trim()
                      ? `No shows found for "${upcomingSearchQuery}"`
                      : 'No shows match the selected filters'
                    }
                  </p>
                )
              }
              return (
                <div className={isCompact ? 'space-y-1' : 'space-y-4'}>
                  {displayShows.map((show) => (
                    <ShowCard
                      key={show.id}
                      show={show}
                      isPast={false}
                      rsvps={rsvpsData[show.id] || { going: [], maybe: [], not_going: [] }}
                      isAdmin={profile.is_admin}
                      onEdit={handleEditShow}
                      onDelete={handleDeleteShow}
                      onRSVPUpdate={() => updateRSVPs(show.id)}
                      onDuplicate={handleDuplicateShow}
                      compact={isCompact}
                    />
                  ))}
                </div>
              )
            })()}
          </TabsContent>
          
          <TabsContent value="past" className="space-y-4">
            <h2 className="sr-only">Past Shows</h2>

            {/* Search bar + compact toggle */}
            {!loading && (
              <div className="flex gap-2">
                <div className="relative flex-1">
                  <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground pointer-events-none" />
                  <Input
                    type="text"
                    placeholder="Search by artist, title, city or venue..."
                    value={pastSearchQuery}
                    onChange={e => setPastSearchQuery(e.target.value)}
                    className="pl-9 pr-9"
                  />
                  {pastSearchQuery && (
                    <button
                      onClick={() => setPastSearchQuery('')}
                      className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground transition-colors"
                      aria-label="Clear search"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  )}
                </div>
                <Button
                  variant="outline"
                  size="icon"
                  onClick={handleToggleCompact}
                  title={isCompact ? 'Switch to expanded view' : 'Switch to compact view'}
                  aria-label={isCompact ? 'Switch to expanded view' : 'Switch to compact view'}
                >
                  {isCompact ? <Maximize2 className="w-4 h-4" /> : <Minimize2 className="w-4 h-4" />}
                </Button>
              </div>
            )}

            {loading ? (
              <>
                <ShowCardSkeleton />
                <ShowCardSkeleton />
                <ShowCardSkeleton />
              </>
            ) : pastShows.length === 0 ? (
              <p className="text-center text-muted-foreground py-8">No past shows</p>
            ) : (() => {
              const displayShows = filterBySearch(pastShows, pastSearchQuery)
              return (
                <>
                  {displayShows.length === 0 ? (
                    <p className="text-center text-muted-foreground py-8">
                      {`No shows found for "${pastSearchQuery}"`}
                    </p>
                  ) : (
                    <div className={isCompact ? 'space-y-1' : 'space-y-4'}>
                      {displayShows.map((show) => (
                        <ShowCard
                          key={show.id}
                          show={show}
                          isPast={true}
                          rsvps={rsvpsData[show.id] || { going: [], maybe: [], not_going: [] }}
                          isAdmin={profile.is_admin}
                          onEdit={handleEditShow}
                          onDelete={handleDeleteShow}
                          onRSVPUpdate={() => updateRSVPs(show.id)}
                          onDuplicate={handleDuplicateShow}
                          onAddMerch={handleAddMerchFromShow}
                          compact={isCompact}
                        />
                      ))}
                    </div>
                  )}

                  {/* Infinite scroll loading indicator */}
                  {loadingMore && (
                    <div className="flex justify-center py-4">
                      <div className="flex items-center gap-2 text-muted-foreground">
                        <div className="animate-spin rounded-full h-4 w-4 border-b-2 border-muted-foreground"></div>
                        <span>Loading more shows...</span>
                      </div>
                    </div>
                  )}

                  {/* Infinite scroll sentinel */}
                  <div ref={sentinelRef} className="h-4" />
                </>
              )
            })()}
          </TabsContent>
          
          <TabsContent value="releases" className="space-y-6">
            <ReleasesFeed userName={profile.display_name} weeks={13} />
          </TabsContent>
        </Tabs>
      </main>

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
    </div>
  )
}