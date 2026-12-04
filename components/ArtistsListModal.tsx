'use client'

import { useState, useEffect, useCallback, useMemo, useRef } from 'react'
import Image from 'next/image'
import { Music, Search, X } from 'lucide-react'
import { SpotifyIcon } from '@/components/SpotifyIcon'
import { ActionButton, Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Artist } from '@/lib/types'
import { normalizeReleaseSearch } from '@/lib/release-catalog'
import { useToast } from '@/components/ui/toast'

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
    if (!window.confirm(`Remove "${artist.artist_name}" and its releases from the community feed?`)) return

    setIsRemoving(true)
    try {
      const response = await fetch(`/api/artists/${artist.id}`, {
        method: 'DELETE'
      })
      
      if (response.ok) {
        setArtists(prev => prev.filter(trackedArtist => trackedArtist.id !== artist.id))
        onArtistRemoved?.(artist.id)
        
        // Show success toast
        showToast({
          title: 'Artist Removed',
          description: `"${artist.artist_name}" was removed from the community feed`,
          type: 'success',
          duration: 4000
        })
      } else {
        console.error('Failed to remove artist')
        showToast({
          title: 'Remove Failed',
          description: 'Failed to remove artist',
          type: 'error',
          duration: 4000
        })
      }
    } catch (error) {
      console.error('Error removing artist:', error)
      showToast({
        title: 'Remove Failed',
        description: 'Failed to remove artist',
        type: 'error',
        duration: 4000
      })
    } finally {
      setIsRemoving(false)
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
          <div className="artist-search" role="search" aria-label="Tracked artists">
            <Search aria-hidden="true" className="music-search-icon" />
            <Input
              ref={searchRef}
              type="search"
              aria-label="Search tracked artists"
              placeholder="Search tracked artists"
              value={search}
              onChange={event => setSearch(event.target.value)}
            />
            {search.length > 0 && (
              <ActionButton
                type="button"
                variant="ghost"
                iconOnly
                className="music-search-clear"
                aria-label="Clear artist search"
                onClick={clearSearch}
              >
                <X aria-hidden="true" />
              </ActionButton>
            )}
          </div>
        )}

        <div className="min-h-0 max-h-[60dvh] overflow-y-auto pe-1">
          {isLoading ? (
            <div className="text-center py-8">
              <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-foreground mx-auto"></div>
              <p role="status" className="text-sm text-muted-foreground mt-2">Loading artists...</p>
            </div>
          ) : error ? (
            <div className="text-center py-8">
              <p className="text-danger mb-4">{error}</p>
              <Button onClick={fetchArtists} size="sm">Try Again</Button>
            </div>
          ) : artists.length === 0 ? (
            <div className="text-center py-8">
              <Music className="h-12 w-12 text-muted-foreground/40 mx-auto mb-4" />
              <h3 className="text-lg font-medium mb-2">No artists tracked</h3>
              <p className="text-muted-foreground">
                Add some artists to start tracking their releases!
              </p>
            </div>
          ) : filteredArtists.length === 0 ? (
            <div className="text-center py-8" role="status">
              <Search className="h-12 w-12 text-muted-foreground/40 mx-auto mb-4" />
              <h3 className="text-lg font-medium mb-2">No matching artists</h3>
              <p className="text-muted-foreground mb-4">Try another artist name.</p>
              <Button onClick={clearSearch} size="sm" variant="outline">Clear Search</Button>
            </div>
          ) : (
            <ul className="tracked-artists-list">
              {filteredArtists.map((artist) => (
                <li key={artist.id} className="flex items-center gap-2 py-2 sm:gap-3">
                  {artist.image_url && (
                    <Image src={artist.image_url} alt="" width={40} height={40} className="size-10 shrink-0 rounded-full object-cover" />
                  )}
                  <div className="min-w-0 flex-1">
                    <h3 className="break-words font-semibold">{artist.artist_name}</h3>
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
                    onClick={() => handleRemoveArtist(artist)}
                    aria-label={`Remove ${artist.artist_name}`}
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
    </Dialog>
  )
}
