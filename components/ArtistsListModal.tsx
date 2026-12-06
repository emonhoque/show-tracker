'use client'

import { useState, useEffect, useCallback, useMemo, useRef } from 'react'
import Image from 'next/image'
import Link from 'next/link'
import { Music, Search, X } from 'lucide-react'
import { SpotifyIcon } from '@/components/SpotifyIcon'
import { ActionButton } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog'
import { SearchField } from '@/components/ui/search-field'
import { ConfirmDialog } from '@/components/ui/confirm-dialog'
import { EmptyState, ErrorState } from '@/components/ui/state-panel'
import { Artist } from '@/lib/types'
import { artistPath } from '@/lib/entities'
import { normalizeReleaseSearch } from '@/lib/release-catalog'
import { useToast } from '@/components/ui/toast'
import { Spinner } from '@/components/ui/spinner'

interface ArtistsListModalProps {
  onArtistRemoved?: (artistId: string) => void
}

export function ArtistsListModal({ onArtistRemoved }: ArtistsListModalProps) {
  const [open, setOpen] = useState(false)
  const [artists, setArtists] = useState<Artist[]>([])
  const [isLoading, setIsLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [search, setSearch] = useState('')
  const searchRef = useRef<HTMLInputElement>(null)
  const [isRemoving, setIsRemoving] = useState(false)
  const [pendingRemoval, setPendingRemoval] = useState<Artist | null>(null)
  const { showToast } = useToast()

  const fetchArtists = useCallback(async () => {
    setIsLoading(true)
    setError(null)
    
    try {
      const response = await fetch('/api/artists')
      if (response.ok) {
        const data = await response.json()
        setArtists(data)
      } else {
        const errorMessage = 'Failed to fetch artists'
        setError(errorMessage)
        showToast({
          title: 'Load Failed',
          description: errorMessage,
          type: 'error',
          duration: 4000
        })
      }
    } catch (err) {
      const errorMessage = 'Error loading artists'
      setError(errorMessage)
      console.error('Error fetching artists:', err)
      showToast({
        title: 'Load Failed',
        description: errorMessage,
        type: 'error',
        duration: 4000
      })
    } finally {
      setIsLoading(false)
    }
  }, [showToast])

  useEffect(() => {
    if (open) {
      queueMicrotask(() => fetchArtists())
    }
  }, [open, fetchArtists])

  const handleOpenChange = (next: boolean) => {
    setOpen(next)
    if (next) setSearch('')
  }

  const query = normalizeReleaseSearch(search)
  const filteredArtists = useMemo(() => {
    if (!query) return artists
    return artists.filter(artist => normalizeReleaseSearch(artist.artist_name).includes(query))
  }, [artists, query])

  const clearSearch = () => {
    setSearch('')
    searchRef.current?.focus()
  }

  const handleRemoveArtist = async (artist: Artist) => {
    setIsRemoving(true)
    try {
      // Stops tracking only: the artist, its shows and its stored releases are kept (DEC-137).
      const response = await fetch(`/api/artists/${artist.id}/tracking`, {
        method: 'DELETE'
      })
      
      if (response.ok) {
        setArtists(prev => prev.filter(trackedArtist => trackedArtist.id !== artist.id))
        onArtistRemoved?.(artist.id)
        
        // Show success toast
        showToast({
          title: 'Stopped tracking',
          description: `"${artist.artist_name}" is no longer tracked. Its artist page and shows are kept.`,
          type: 'success',
          duration: 4000
        })
      } else {
        console.error('Failed to stop tracking')
        showToast({
          title: 'Could not stop tracking',
          description: 'Please try again.',
          type: 'error',
          duration: 4000
        })
      }
    } catch (error) {
      console.error('Error stopping tracking:', error)
      showToast({
        title: 'Could not stop tracking',
        description: 'Please try again.',
        type: 'error',
        duration: 4000
      })
    } finally {
      setIsRemoving(false)
      setPendingRemoval(null)
    }
  }

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogTrigger asChild>
        <ActionButton type="button">
          <Music aria-hidden="true" className="h-4 w-4" />
          Manage Artists
        </ActionButton>
      </DialogTrigger>
      <DialogContent className="tracked-artists-dialog max-h-[85dvh] sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Tracked Artists ({artists.length})</DialogTitle>
          <DialogDescription>Artists tracked in the community release feed.</DialogDescription>
        </DialogHeader>
        
        {!isLoading && !error && artists.length > 0 && (
          <SearchField
            ref={searchRef}
            value={search}
            onValueChange={setSearch}
            label="Search tracked artists"
            wrapperClassName="artist-search"
          />
        )}

        <div className="min-h-0 max-h-[60dvh] overflow-y-auto pe-1">
          {isLoading ? (
            <div className="text-center py-8">
              <Spinner size="lg" className="mx-auto" />
              <p role="status" className="text-sm text-muted-foreground mt-2">Loading artists...</p>
            </div>
          ) : error ? (
            <ErrorState title="Couldn't load artists" description={error} onRetry={fetchArtists} />
          ) : artists.length === 0 ? (
            <EmptyState icon={Music} title="No artists tracked" description="Add some artists to start tracking their releases." />
          ) : filteredArtists.length === 0 ? (
            <EmptyState icon={Search} title="No matching artists" description="Try another artist name." secondaryLabel="Clear search" onSecondary={clearSearch} />
          ) : (
            <ul className="tracked-artists-list">
              {filteredArtists.map((artist) => (
                <li key={artist.id} className="flex items-center gap-2 py-2 sm:gap-3">
                  {artist.image_url && (
                    <Image src={artist.image_url} alt="" width={40} height={40} className="size-10 shrink-0 rounded-full object-cover" />
                  )}
                  <div className="min-w-0 flex-1">
                    <h3 className="break-words font-semibold">
                      <Link href={artistPath(artist.id)} className="release-artist-link">{artist.artist_name}</Link>
                    </h3>
                    <div className="flex flex-wrap gap-x-2 text-xs text-muted-foreground">
                      {artist.followers_count != null && <span>{artist.followers_count.toLocaleString()} followers</span>}
                      {artist.popularity != null && <span>Popularity: {artist.popularity}</span>}
                    </div>
                    {artist.genres && artist.genres.length > 0 && (
                      <p className="break-words text-xs text-muted-foreground">{artist.genres.slice(0, 3).join(', ')}</p>
                    )}
                  </div>
                  {artist.spotify_url && (
                    <ActionButton asChild iconOnly="mobile" className="music-icon-action music-spotify-action">
                      <a href={artist.spotify_url} target="_blank" rel="noopener noreferrer" aria-label={`Open ${artist.artist_name} on Spotify`}>
                        <SpotifyIcon />
                        <span className="hidden sm:inline">Spotify</span>
                      </a>
                    </ActionButton>
                  )}
                  <ActionButton
                    type="button"
                    variant="ghost"
                    iconOnly
                    disabled={isRemoving}
                    onClick={() => setPendingRemoval(artist)}
                    aria-label={`Stop tracking ${artist.artist_name}`}
                    className="text-danger hover:text-danger"
                  >
                    <X aria-hidden="true" />
                  </ActionButton>
                </li>
              ))}
            </ul>
          )}
        </div>
      </DialogContent>
      <ConfirmDialog
        open={pendingRemoval !== null}
        onOpenChange={(next) => { if (!next && !isRemoving) setPendingRemoval(null) }}
        title="Stop tracking this artist?"
        description={
          <>
            New releases from <strong>&ldquo;{pendingRemoval?.artist_name}&rdquo;</strong> stop appearing on the Music
            page for everyone. The artist page, its shows and its existing releases are kept.
          </>
        }
        confirmLabel="Stop tracking"
        loadingLabel="Stopping..."
        loading={isRemoving}
        onConfirm={() => { if (pendingRemoval) void handleRemoveArtist(pendingRemoval) }}
      />
    </Dialog>
  )
}
