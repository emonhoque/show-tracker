'use client'

import { useMemo, useRef, useState } from 'react'
import Link from 'next/link'
import { MoreHorizontal, Music, SearchX, UserMinus } from 'lucide-react'
import { AppleMusicIcon } from '@/components/AppleMusicIcon'
import { SpotifyIcon } from '@/components/SpotifyIcon'
import { ActionButton, IconButton } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { ConfirmDialog } from '@/components/ui/confirm-dialog'
import { IdentityRow, IdentityThumb } from '@/components/ui/identity-row'
import { Spinner } from '@/components/ui/spinner'
import { EmptyState, ErrorState } from '@/components/ui/state-panel'
import { useToast } from '@/components/ui/toast'
import { isAppleMusicArtistUrl } from '@/lib/apple-music'
import { artistPath } from '@/lib/entities'
import { normalizeReleaseSearch } from '@/lib/release-catalog'
import type { Artist } from '@/lib/types'

interface TrackedArtistsViewProps {
  artists: Artist[]
  loading: boolean
  error: string | null
  search: string
  onRetry: () => void
  onClearSearch: () => void
  onAddArtist: () => void
  onArtistRemoved: (artistId: string) => void
  searchInputRef?: React.RefObject<HTMLInputElement | null>
}

export function TrackedArtistsView({
  artists,
  loading,
  error,
  search,
  onRetry,
  onClearSearch,
  onAddArtist,
  onArtistRemoved,
  searchInputRef,
}: TrackedArtistsViewProps) {
  const [isRemoving, setIsRemoving] = useState(false)
  const [pendingRemoval, setPendingRemoval] = useState<Artist | null>(null)
  const removingIndexRef = useRef<number>(-1)
  const stopTriggerRef = useRef<HTMLButtonElement | null>(null)
  const nextFocusRef = useRef<{ type: 'artist'; id: string } | { type: 'search' } | null>(null)
  const listRef = useRef<HTMLUListElement>(null)
  const { showToast } = useToast()

  const query = normalizeReleaseSearch(search)
  const filteredArtists = useMemo(() => {
    if (!query) return artists
    return artists.filter((artist) => normalizeReleaseSearch(artist.artist_name).includes(query))
  }, [artists, query])

  const handleRemoveArtist = async (artist: Artist) => {
    setIsRemoving(true)
    const idx = removingIndexRef.current
    const nextCandidate = filteredArtists[idx + 1]
    const prevCandidate = idx > 0 ? filteredArtists[idx - 1] : undefined
    try {
      // Stops tracking only: the artist, its shows and its stored releases are kept (DEC-137).
      const response = await fetch(`/api/artists/${artist.id}/tracking`, {
        method: 'DELETE',
      })

      if (response.ok) {
        nextFocusRef.current = nextCandidate
          ? { type: 'artist', id: nextCandidate.id }
          : prevCandidate
            ? { type: 'artist', id: prevCandidate.id }
            : { type: 'search' }
        setPendingRemoval(null)
        onArtistRemoved(artist.id)

        showToast({
          title: 'Stopped tracking',
          description: `“${artist.artist_name}” is no longer tracked. Its artist page and shows are kept.`,
          type: 'success',
          duration: 4000,
        })
      } else {
        console.error('Failed to stop tracking')
        setPendingRemoval(null)
        showToast({
          title: 'Could not stop tracking',
          description: 'Try again.',
          type: 'error',
          duration: 4000,
        })
      }
    } catch (caught) {
      console.error('Error stopping tracking:', caught)
      setPendingRemoval(null)
      showToast({
        title: 'Could not stop tracking',
        description: 'Try again.',
        type: 'error',
        duration: 4000,
      })
    } finally {
      setIsRemoving(false)
    }
  }

  return (
    <>
      {loading ? (
        <p role="status" className="flex items-center gap-2 py-6 text-sm text-muted-foreground">
          <Spinner />
          Loading artists…
        </p>
      ) : error ? (
        <ErrorState title="Could not load artists" description={error} onRetry={onRetry} />
      ) : artists.length === 0 ? (
        <EmptyState
          icon={Music}
          title="No artists tracked"
          description="Add an artist to start tracking their releases."
          actionLabel="Add artist"
          onAction={onAddArtist}
        />
      ) : filteredArtists.length === 0 ? (
        <EmptyState
          icon={SearchX}
          title="No matching artists"
          description="Try another artist name."
          secondaryLabel="Clear search"
          onSecondary={() => {
            onClearSearch()
            searchInputRef?.current?.focus()
          }}
        />
      ) : (
        <ul ref={listRef} className="music-artist-grid">
          {filteredArtists.map((artist, index) => {
            const stats = [
              artist.followers_count != null ? `${artist.followers_count.toLocaleString()} followers` : null,
              artist.popularity != null ? `Popularity: ${artist.popularity}` : null,
            ]
              .filter(Boolean)
              .join(' · ')
            const genres = artist.genres?.length ? artist.genres.slice(0, 3).join(', ') : null

            return (
              <IdentityRow
                key={artist.id}
                thumb={<IdentityThumb src={artist.image_url} kind="artist" size={52} />}
                title={
                  <Link href={artistPath(artist)} className="release-artist-link" prefetch={false}>
                    {artist.artist_name}
                  </Link>
                }
                meta={
                  stats || genres ? (
                    <>
                      {stats}
                      {genres && <span className="block">{genres}</span>}
                    </>
                  ) : undefined
                }
                actions={
                  <>
                    {artist.spotify_url && (
                      <ActionButton asChild iconOnly className="music-icon-action music-spotify-action">
                        <a
                          href={artist.spotify_url}
                          target="_blank"
                          rel="noopener noreferrer"
                          aria-label={`Open ${artist.artist_name} on Spotify`}
                        >
                          <SpotifyIcon />
                        </a>
                      </ActionButton>
                    )}
                    {isAppleMusicArtistUrl(artist.apple_music_url) && (
                      <ActionButton asChild iconOnly className="music-icon-action music-apple-action">
                        <a
                          href={artist.apple_music_url}
                          target="_blank"
                          rel="noopener noreferrer"
                          aria-label={`Open ${artist.artist_name} on Apple Music`}
                          title="Open on Apple Music"
                        >
                          <AppleMusicIcon />
                        </a>
                      </ActionButton>
                    )}
                    {/* Stop tracking sits in the row's overflow menu, behind a confirmation, instead of a red X on
                        every row (FC-048, QA-016); the platform links stay one tap away. */}
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <IconButton
                          type="button"
                          label={`More actions for ${artist.artist_name}`}
                          data-stop-artist={artist.id}
                          disabled={isRemoving}
                          className="text-muted-foreground"
                        >
                          <MoreHorizontal aria-hidden="true" />
                        </IconButton>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end">
                        <DropdownMenuItem
                          variant="destructive"
                          onSelect={() => {
                            removingIndexRef.current = index
                            stopTriggerRef.current = listRef.current?.querySelector<HTMLButtonElement>(`button[data-stop-artist="${artist.id}"]`) ?? null
                            setPendingRemoval(artist)
                          }}
                        >
                          <UserMinus aria-hidden="true" />
                          Stop tracking
                        </DropdownMenuItem>
                      </DropdownMenuContent>
                    </DropdownMenu>
                  </>
                }
              />
            )
          })}
        </ul>
      )}

      <ConfirmDialog
        open={pendingRemoval !== null}
        onOpenChange={(next) => {
          if (!next && !isRemoving) setPendingRemoval(null)
        }}
        onCloseAutoFocus={(event) => {
          const target = nextFocusRef.current
          if (target) {
            nextFocusRef.current = null
            event.preventDefault()
            if (target.type === 'artist') {
              const btn = listRef.current?.querySelector<HTMLButtonElement>(`button[data-stop-artist="${target.id}"]`)
              if (btn) {
                btn.focus()
                return
              }
            }
            searchInputRef?.current?.focus()
            return
          }
          if (stopTriggerRef.current?.isConnected) {
            event.preventDefault()
            stopTriggerRef.current.focus()
          }
        }}
        title="Stop tracking this artist?"
        description={
          <>
            New releases from <strong>&ldquo;{pendingRemoval?.artist_name}&rdquo;</strong> stop appearing on the Music
            page for everyone. The artist page, its shows and its existing releases are kept.
          </>
        }
        confirmLabel="Stop tracking"
        loadingLabel="Stopping…"
        loading={isRemoving}
        onConfirm={() => {
          if (pendingRemoval) void handleRemoveArtist(pendingRemoval)
        }}
      />
    </>
  )
}
