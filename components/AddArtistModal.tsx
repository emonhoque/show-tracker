'use client'

import { useState, type FormEvent } from 'react'
import { Search, Plus } from 'lucide-react'
import { ActionButton, IconButton } from '@/components/ui/button'
import { Alert } from '@/components/ui/alert'
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog'
import { IdentityList, IdentityRow, IdentityThumb } from '@/components/ui/identity-row'
import { SearchField } from '@/components/ui/search-field'
import { SpotifyArtist, Artist } from '@/lib/types'
import { SpotifyDisclaimer } from '@/components/SpotifyDisclaimer'
import { useToast } from '@/components/ui/toast'
import { Spinner } from '@/components/ui/spinner'
import { PossibleExistingNote } from '@/components/PossibleExistingNote'
import { useArtistIdentityChoice } from '@/components/ArtistIdentityChoice'

interface AddArtistModalProps {
  onArtistAdded?: (artist: Artist) => void
  open?: boolean
  onOpenChange?: (open: boolean) => void
}

export function AddArtistModal({ onArtistAdded, open: controlledOpen, onOpenChange: controlledOnOpenChange }: AddArtistModalProps) {
  const [internalOpen, setInternalOpen] = useState(false)
  const open = controlledOpen ?? internalOpen
  const setOpen = controlledOnOpenChange ?? setInternalOpen
  const [searchQuery, setSearchQuery] = useState('')
  const [searchedQuery, setSearchedQuery] = useState('')
  const [searchResults, setSearchResults] = useState<SpotifyArtist[]>([])
  const [isSearching, setIsSearching] = useState(false)
  const [addingId, setAddingId] = useState<string | null>(null)
  const [spotifyError, setSpotifyError] = useState<string | null>(null)
  const [inlineError, setInlineError] = useState<string | null>(null)
  const { showToast } = useToast()
  const { submit: postWithChoice, dialog: choiceDialog } = useArtistIdentityChoice()

  const handleSearch = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const query = searchQuery.trim()
    if (!query || isSearching) return

    setIsSearching(true)
    setSpotifyError(null)
    setInlineError(null)
    try {
      const response = await fetch(`/api/artists/search?q=${encodeURIComponent(query)}&limit=10`)
      if (response.ok) {
        const data = await response.json()
        setSearchResults(data.artists || [])
        setSearchedQuery(query)
      } else {
        const errorData = await response.json().catch(() => ({}))
        if (response.status === 503) {
          setSpotifyError(errorData.error || 'Artist search is unavailable right now')
        } else {
          console.error('Search failed', response.status, response.statusText)
          setInlineError(errorData.error || 'Could not search for artists.')
        }
      }
    } catch (error) {
      console.error('Search error:', error)
      setInlineError('Check your connection and try again.')
    } finally {
      setIsSearching(false)
    }
  }

  const handleAddArtist = async (spotifyArtist: SpotifyArtist) => {
    setAddingId(spotifyArtist.id)
    setSpotifyError(null)
    setInlineError(null)
    try {
      // The server asks for a choice first when a same-name artist without a Spotify profile exists (WP-02).
      const response = await postWithChoice('/api/artists', { spotifyId: spotifyArtist.id })
      if (!response) return

      if (response.ok) {
        const newArtist = await response.json()
        onArtistAdded?.(newArtist)

        showToast({
          title: 'Artist added',
          description: `“${spotifyArtist.name}” is now tracked for the whole group.`,
          type: 'success',
          duration: 4000,
        })

        setOpen(false)
        setSearchQuery('')
        setSearchedQuery('')
        setSearchResults([])
      } else {
        const errorData = await response.json().catch(() => ({}))
        if (response.status === 503) {
          setSpotifyError(errorData.error || 'Artist search is unavailable right now')
        } else {
          console.error('Failed to add artist')
          setInlineError(errorData.error || 'Could not add artist.')
        }
      }
    } catch (error) {
      console.error('Add artist error:', error)
      setInlineError('Could not add artist. Check your connection and try again.')
    } finally {
      setAddingId(null)
    }
  }

  return (
    <>
    {choiceDialog}
    <Dialog open={open} onOpenChange={(next) => { if (next) setSpotifyError(null); setOpen(next) }}>
      <DialogTrigger asChild>
        <ActionButton type="button" variant="default">
          <Plus aria-hidden="true" />
          Add artist
        </ActionButton>
      </DialogTrigger>
      <DialogContent size="picker">
        <DialogHeader
          tools={
            !spotifyError ? (
              <form className="flex gap-2" onSubmit={handleSearch}>
                <SearchField
                  label="Artist name"
                  placeholder="Artist name"
                  value={searchQuery}
                  onValueChange={setSearchQuery}
                  wrapperClassName="flex-1"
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
            ) : undefined
          }
        >
          <DialogTitle>Add artist</DialogTitle>
          <DialogDescription>Search Spotify for an artist to track for the whole group.</DialogDescription>
        </DialogHeader>
        <DialogBody>
          {spotifyError ? (
            <SpotifyDisclaimer feature="artist search" />
          ) : (
            <>
              {inlineError && <Alert tone="danger">{inlineError}</Alert>}

              {isSearching && (
                <p role="status" className="flex items-center gap-2 py-2 text-sm text-muted-foreground">
                  <Spinner />
                  Searching…
                </p>
              )}

              {searchResults.length > 0 && !isSearching && (
                <IdentityList>
                  {searchResults.map((artist) => {
                    const meta = [
                      artist.followers?.total != null ? `${artist.followers.total.toLocaleString()} followers` : null,
                      artist.genres && artist.genres.length > 0 ? artist.genres.slice(0, 3).join(', ') : null,
                    ]
                      .filter(Boolean)
                      .join(' · ')
                    return (
                      <IdentityRow
                        key={artist.id}
                        thumb={<IdentityThumb src={artist.images?.[0]?.url} kind="artist" />}
                        title={artist.name}
                        meta={(meta || artist.possible_existing?.length) ? <>{meta}<PossibleExistingNote artists={artist.possible_existing} /></> : undefined}
                        actions={
                          <IconButton
                            type="button"
                            variant="outline"
                            onClick={() => void handleAddArtist(artist)}
                            disabled={addingId !== null}
                            loading={addingId === artist.id}
                            label={`Add ${artist.name}`}
                          >
                            <Plus aria-hidden="true" />
                          </IconButton>
                        }
                      />
                    )
                  })}
                </IdentityList>
              )}

              {searchResults.length === 0 && !isSearching && searchedQuery && !inlineError && (
                <p role="status" className="py-2 text-sm text-muted-foreground">
                  No artists found. Try another name.
                </p>
              )}
            </>
          )}
        </DialogBody>
      </DialogContent>
    </Dialog>
    </>
  )
}
