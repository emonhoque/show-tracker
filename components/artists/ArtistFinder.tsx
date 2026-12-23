'use client'

import { useEffect, useState, useSyncExternalStore, type ReactNode, type Ref } from 'react'
import { ExternalLink } from 'lucide-react'
import { suggestionMessage, useSuggestionQueue } from '@/components/SpotifyArtistPicker'
import { Button } from '@/components/ui/button'
import { IdentityList, IdentityRow, IdentityThumb } from '@/components/ui/identity-row'
import { SearchField } from '@/components/ui/search-field'
import { finderResults, type KnownArtist } from '@/lib/artist-finder'
import type { SpotifyCandidate } from '@/lib/spotify-suggestions'
import './artist-finder.css'

/** What a person picked: an artist already in Show Tracker (`id`), or a Spotify artist that is not there yet (`spotify_id`, no `id`). */
export type ArtistChoice = {
  id: string | null
  spotify_id: string | null
  artist_name: string
  disambiguation: string | null
  image_url: string | null
}

const shows = (count: number | undefined) => (count ? `${count} ${count === 1 ? 'show' : 'shows'}` : 'No shows yet')

/**
 * Find an artist by name (FT-0140, FT-0201). Artists already in Show Tracker come first, from the application's own search. With `spotify`,
 * Spotify's results follow under their own heading. A Spotify result whose profile Show Tracker already holds is that artist, so it joins
 * the first list and is never offered as a new one. Picking only reports the choice: this component creates nothing.
 */
export function ArtistFinder({ label, value, onValueChange, action, onPick, spotify = false, note, placeholder = 'Search artists', ref }: {
  label: string
  value: string
  onValueChange: (value: string) => void
  /** The button on every result, such as "Add" or "Choose". */
  action: string
  onPick: (choice: ArtistChoice) => void
  spotify?: boolean
  /** Replaces the button for an artist that cannot be picked, such as "On your list": words, or a control of the caller's own. */
  note?: (artistId: string) => ReactNode
  placeholder?: string
  ref?: Ref<HTMLInputElement>
}) {
  const term = value.trim().slice(0, 100)
  const [own, setOwn] = useState<{ term: string; failed: boolean; artists: KnownArtist[] } | null>(null)
  const [asked, setAsked] = useState('')
  const queue = useSuggestionQueue()
  const state = useSyncExternalStore(queue.subscribe, () => queue.read(asked), () => queue.read(asked))

  useEffect(() => {
    if (!term) return
    const controller = new AbortController()
    const timer = setTimeout(async () => {
      try {
        const response = await fetch(`/api/artists/identities?q=${encodeURIComponent(term)}`, { signal: controller.signal })
        const data = await response.json().catch(() => null)
        if (!response.ok || !Array.isArray(data?.artists)) throw new Error('search')
        setOwn({ term, failed: false, artists: data.artists })
      } catch (error) { if ((error as Error).name !== 'AbortError') setOwn({ term, failed: true, artists: [] }) }
    }, 250)
    return () => { clearTimeout(timer); controller.abort() }
  }, [term])

  // Spotify is asked a little later than our own list, and never for a single letter: every search spends the shared quota.
  useEffect(() => {
    if (!spotify || term.length < 2) return
    const timer = setTimeout(() => { setAsked(term); void queue.search(term) }, 600)
    return () => clearTimeout(timer)
  }, [spotify, term, queue])

  const found = term ? own : null
  const answered = spotify && term.length >= 2 && asked === term && state.status === 'ready' ? state.candidates : []
  const { local, fresh } = finderResults(found?.artists ?? [], answered, found?.term ?? term)
  const spotifyText = !spotify || term.length < 2 ? ''
    : asked !== term || state.status === 'loading' ? 'Searching Spotify…'
      : state.status === 'ready' && state.candidates.length > 0 ? (fresh.length ? '' : 'Every match on Spotify is already in Show Tracker.')
        : suggestionMessage(state, asked, queue.secondsUntilResume())

  const button = (name: string, choice: ArtistChoice) => (
    <Button type="button" size="sm" variant="outline" onClick={() => onPick(choice)}>{action}<span className="sr-only"> {name}</span></Button>
  )
  const meta = (candidate: SpotifyCandidate) => (
    <>{candidate.genres.length > 0 && <>{candidate.genres.join(', ')} · </>}
      <a className="spotify-link" href={candidate.profile_url} target="_blank" rel="noopener noreferrer" aria-label={`Open ${candidate.name} on Spotify (opens in a new tab)`}>
        Open on Spotify<ExternalLink aria-hidden="true" />
      </a></>
  )

  return (
    <div className="artist-finder">
      <SearchField ref={ref} label={label} value={value} onValueChange={onValueChange} placeholder={placeholder} maxLength={100}
        onKeyDown={(event) => { if (event.key === 'Enter') event.preventDefault() }} />
      {(found || local.length > 0) && (
        <section aria-label="Artists in Show Tracker">
          {spotify && <h3 className="artist-finder-heading">In Show Tracker</h3>}
          {local.length > 0 && (
            <IdentityList>
              {local.map((artist) => {
                const instead = note?.(artist.id)
                return (
                  <IdentityRow key={artist.id} thumb={<IdentityThumb src={artist.image_url} />} title={artist.artist_name}
                    meta={[artist.disambiguation, artist.lineup_count === undefined ? null : shows(artist.lineup_count), artist.spotify_id ? null : 'No Spotify link'].filter(Boolean).join(' · ') || undefined}
                    actions={typeof instead === 'string' ? <span className="artist-finder-note">{instead}</span> : instead ? instead
                      : button(artist.artist_name, { id: artist.id, spotify_id: artist.spotify_id, artist_name: artist.artist_name, disambiguation: artist.disambiguation, image_url: artist.image_url })} />
                )
              })}
            </IdentityList>
          )}
          <p className="artist-finder-note" role="status">
            {found?.failed ? 'Could not search Show Tracker. Check your connection and try again.'
              : local.length === 0 ? 'No artist by that name in Show Tracker yet.' : ''}
          </p>
        </section>
      )}
      {spotify && term.length >= 2 && (
        <section aria-label="Artists on Spotify">
          <h3 className="artist-finder-heading">From Spotify</h3>
          {fresh.length > 0 && (
            <IdentityList>
              {fresh.map((candidate) => (
                <IdentityRow key={candidate.id} thumb={<IdentityThumb src={candidate.image_url} />} title={candidate.name} meta={meta(candidate)}
                  actions={button(candidate.name, { id: null, spotify_id: candidate.id, artist_name: candidate.name, disambiguation: null, image_url: candidate.image_url })} />
              ))}
            </IdentityList>
          )}
          <p className="artist-finder-note" role="status">{spotifyText}</p>
          {state.status === 'failed' && state.reason !== 'unavailable' && asked === term && (
            <Button type="button" size="sm" variant="outline" className="w-fit" onClick={() => void queue.search(term)}>Search Spotify again</Button>
          )}
        </section>
      )}
    </div>
  )
}
