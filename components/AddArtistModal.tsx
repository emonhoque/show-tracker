'use client'

import { useState, type FormEvent } from 'react'
import Image from 'next/image'
import { Search, Plus } from 'lucide-react'
import { ActionButton } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog'
import { SpotifyArtist, Artist } from '@/lib/types'
import { SpotifyDisclaimer } from '@/components/SpotifyDisclaimer'
import { useToast } from '@/components/ui/toast'
import { Spinner } from '@/components/ui/spinner'

interface AddArtistModalProps {
  onArtistAdded?: (artist: Artist) => void
}

export function AddArtistModal({ onArtistAdded }: AddArtistModalProps) {
  const [open, setOpen] = useState(false)
  const [searchQuery, setSearchQuery] = useState('')
  const [searchedQuery, setSearchedQuery] = useState('')
  const [searchResults, setSearchResults] = useState<SpotifyArtist[]>([])
  const [isSearching, setIsSearching] = useState(false)
  const [isAdding, setIsAdding] = useState(false)
  const [spotifyError, setSpotifyError] = useState<string | null>(null)
  const { showToast } = useToast()

  const handleSearch = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const query = searchQuery.trim()
    if (!query || isSearching) return

    setIsSearching(true)
    setSpotifyError(null)
    try {
      const response = await fetch(`/api/artists/search?q=${encodeURIComponent(query)}&limit=10`)
      if (response.ok) {
        const data = await response.json()
        setSearchResults(data.artists || [])
        setSearchedQuery(query)
      } else {
        const errorData = await response.json()
        if (response.status === 503) {
          setSpotifyError(errorData.error || 'Artist search is unavailable right now')
          showToast({
            title: 'Search failed',
            description: errorData.error || 'Artist search is unavailable right now',
            type: 'error',
            duration: 4000
          })
        } else {
          console.error('Search failed', response.status, response.statusText)
          showToast({
            title: 'Search failed',
            description: errorData.error || 'Could not search for artists',
            type: 'error',
            duration: 4000
          })
        }
      }
    } catch (error) {
      console.error('Search error:', error)
      showToast({
        title: 'Search failed',
        description: 'Check your connection and try again.',
        type: 'error',
        duration: 4000
      })
    } finally {
      setIsSearching(false)
    }
  }

  const handleAddArtist = async (spotifyArtist: SpotifyArtist) => {
    setIsAdding(true)
    setSpotifyError(null)
    try {
      const response = await fetch('/api/artists', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          spotifyId: spotifyArtist.id,
        })
      })

      if (response.ok) {
        const newArtist = await response.json()
        onArtistAdded?.(newArtist)
        
        // Show success toast
        showToast({
          title: 'Artist added',
          description: `“${spotifyArtist.name}” was added to the community feed.`,
          type: 'success',
          duration: 4000
        })
        
        setOpen(false)
        setSearchQuery('')
        setSearchedQuery('')
        setSearchResults([])
      } else {
        const errorData = await response.json()
        if (response.status === 503) {
          setSpotifyError(errorData.error || 'Artist search is unavailable right now')
          showToast({
            title: 'Add failed',
            description: errorData.error || 'Artist search is unavailable right now',
            type: 'error',
            duration: 4000
          })
        } else {
          console.error('Failed to add artist')
          showToast({
            title: 'Add failed',
            description: errorData.error || 'Could not add artist',
            type: 'error',
            duration: 4000
          })
        }
      }
    } catch (error) {
      console.error('Add artist error:', error)
      showToast({
        title: 'Add failed',
        description: 'Could not add artist',
        type: 'error',
        duration: 4000
      })
    } finally {
      setIsAdding(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <ActionButton type="button" variant="default">
          <Plus aria-hidden="true" className="h-4 w-4" />
          Add artist
        </ActionButton>
      </DialogTrigger>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Add artist</DialogTitle>
          <DialogDescription>Search Spotify for an artist to track in the community release feed.</DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          {spotifyError ? (
            <SpotifyDisclaimer feature="artist search" />
          ) : (
            <>
              <form className="flex gap-2" onSubmit={handleSearch}>
                <Input
                  aria-label="Artist name"
                  placeholder="Artist name"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  className="h-[var(--action-control-size)] min-w-0 flex-1 rounded-control"
                />
                <ActionButton
                  type="submit"
                  disabled={isSearching || !searchQuery.trim()}
                  iconOnly
                  aria-label="Search for artist"
                >
                  <Search aria-hidden="true" />
                </ActionButton>
              </form>
              {isSearching && (
                <div role="status" className="text-center py-4">
                  <Spinner className="mx-auto" />
                  <p className="text-sm text-muted-foreground mt-2">Searching…</p>
                </div>
              )}

              {searchResults.length > 0 && !isSearching && (
                <ul className="-mx-1 max-h-60 divide-y divide-border overflow-y-auto px-1">
                  {searchResults.map((artist) => (
                    <li key={artist.id} className="flex items-center gap-3 py-2">
                      {artist.images?.[0] && (
                        <Image
                          src={artist.images[0].url}
                          alt=""
                          width={40}
                          height={40}
                          className="size-10 shrink-0 rounded-full object-cover"
                        />
                      )}
                      <div className="min-w-0 flex-1">
                        <h3 className="break-words font-semibold">{artist.name}</h3>
                        {artist.followers?.total != null && (
                          <p className="text-sm text-muted-foreground">{artist.followers.total.toLocaleString()} followers</p>
                        )}
                        {artist.genres && artist.genres.length > 0 && (
                          <p className="break-words text-xs text-muted-foreground">{artist.genres.slice(0, 3).join(', ')}</p>
                        )}
                      </div>
                      <ActionButton
                        type="button"
                        iconOnly
                        onClick={() => handleAddArtist(artist)}
                        disabled={isAdding}
                        aria-label={`Add ${artist.name}`}
                      >
                        <Plus aria-hidden="true" />
                      </ActionButton>
                    </li>
                  ))}
                </ul>
              )}

              {searchResults.length === 0 && !isSearching && searchedQuery && (
                <div role="status" className="text-center py-4">
                  <p className="text-muted-foreground">No artists found</p>
                </div>
              )}
            </>
          )}
        </div>
      </DialogContent>
    </Dialog>
  )
}
