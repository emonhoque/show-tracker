'use client'

import { useEffect, useId, useState, useSyncExternalStore } from 'react'
import { ExternalLink, Music2 } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Field } from '@/components/ui/form'
import { suggestionKey, SuggestionQueue, type SpotifyCandidate, type SuggestionState } from '@/lib/spotify-suggestions'
import './spotify-picker.css'

// MAINT-18: the one Spotify artist picker, shared by the Bulk Import review, the artist Spotify dialog and Artist
// Management. It shows suggestions for an administrator to choose from: artwork, name, up to two genres, a link to the
// profile on Spotify and whether Show Tracker already has that profile. Nothing is ever pre-selected, and a matching name
// is only a label. Selection is a native radio group, so arrow keys and the screen reader's group announcement work.

/** A queue private to one dialog: no automatic cap, because every search there is one the administrator asked for. */
export function useSuggestionQueue(): SuggestionQueue {
  const [queue] = useState(() => new SuggestionQueue({ cap: Number.POSITIVE_INFINITY }))
  useEffect(() => () => queue.dispose(), [queue])
  return queue
}

export function SpotifyCandidateList({ name, candidates, value, onChange, groupName, legend }: {
  /** The name being matched, so a same-name result can be labelled (never chosen) for the administrator. */
  name: string
  candidates: readonly SpotifyCandidate[]
  value: string | null
  onChange: (candidate: SpotifyCandidate) => void
  groupName: string
  legend: string
}) {
  const sameName = suggestionKey(name)
  return (
    <fieldset className="spotify-candidates">
      <legend className="sr-only">{legend}</legend>
      {candidates.map((candidate) => {
        const selected = value === candidate.id
        const id = `${groupName}-${candidate.id}`
        return (
          <div key={candidate.id} className="spotify-candidate" data-selected={selected} data-focus-proxy="">
            <label htmlFor={id}>
              <input id={id} type="radio" name={groupName} checked={selected} onChange={() => onChange(candidate)} />
              <span className="spotify-candidate-art" aria-hidden="true">
                {candidate.image_url
                  // eslint-disable-next-line @next/next/no-img-element -- Spotify's artwork host, with an icon fallback
                  ? <img src={candidate.image_url} alt="" referrerPolicy="no-referrer" draggable={false} />
                  : <Music2 />}
              </span>
              <span className="spotify-candidate-text">
                <span className="spotify-candidate-name">{candidate.name}</span>
                <span className="spotify-candidate-meta">
                  {candidate.genres.length > 0 ? <span>{candidate.genres.join(' · ')}</span> : <span>No genre listed</span>}
                  {typeof candidate.followers === 'number' && <span>{candidate.followers.toLocaleString('en-US')} followers</span>}
                  {suggestionKey(candidate.name) === sameName && <Badge variant="outline">Same name</Badge>}
                  {candidate.show_tracker && (
                    <Badge variant="info">
                      In Show Tracker as “{candidate.show_tracker.artist_name}”{candidate.show_tracker.is_active ? ' · release tracking on' : ''}
                    </Badge>
                  )}
                </span>
              </span>
            </label>
            <Button variant="link" size="sm" asChild className="spotify-candidate-open">
              <a href={candidate.profile_url} target="_blank" rel="noopener noreferrer" aria-label={`Open ${candidate.name} on Spotify (opens in a new tab)`}>
                Open on Spotify<ExternalLink aria-hidden="true" />
              </a>
            </Button>
          </div>
        )
      })}
    </fieldset>
  )
}

/** The message under the suggestions for a state, or an empty string when the list speaks for itself. */
export function suggestionMessage(state: SuggestionState, query: string, secondsToResume: number): string {
  switch (state.status) {
    case 'loading': return 'Searching Spotify…'
    case 'queued': return 'Waiting for its turn to search Spotify…'
    case 'ready': return state.candidates.length
      ? `${state.candidates.length} suggestion${state.candidates.length === 1 ? '' : 's'} from Spotify. Choose the right profile, or none of them.`
      : `Spotify found no artists for “${query.trim()}”. Try another spelling.`
    case 'failed':
      if (state.reason === 'rate-limited') return secondsToResume > 0 ? `Spotify is busy. Try again in ${secondsToResume} second${secondsToResume === 1 ? '' : 's'}.` : 'Spotify is busy. Try again in a moment.'
      if (state.reason === 'unavailable') return 'Spotify search is not available right now.'
      if (state.reason === 'timeout') return 'Spotify did not answer in time. Try again.'
      return 'Spotify search failed. Try again.'
    default: return ''
  }
}

/**
 * A search box, its results and a status line, over a SuggestionQueue. `queue` is shared by a screen that also queues
 * automatic searches (Bulk Import); without it the picker uses its own. The chosen candidate is reported through
 * `onChange`; the parent decides what choosing means.
 */
export function SpotifyArtistPicker({ name, queue, value, onChange, groupName, autoSearch = false, compact = false }: {
  name: string
  queue: SuggestionQueue
  value: string | null
  onChange: (candidate: SpotifyCandidate | null) => void
  groupName?: string
  /** Search for `name` as soon as the picker appears (the administrator asked for it by opening it). */
  autoSearch?: boolean
  /** For a long list of rows (Bulk Import): the search box stays hidden until "Search again", and results can be loaded on request. */
  compact?: boolean
}) {
  const generated = useId()
  const group = groupName ?? `spotify-${generated}`
  const [query, setQuery] = useState(name)
  const [asked, setAsked] = useState(name)
  const [searchOpen, setSearchOpen] = useState(!compact)
  const state = useSyncExternalStore(queue.subscribe, () => queue.read(asked), () => queue.read(asked))
  const status = useSyncExternalStore(queue.subscribe, queue.getStatus, queue.getStatus)
  const [, tick] = useState(0)
  useEffect(() => { if (autoSearch && queue.read(name).status === 'idle') void queue.search(name) }, [autoSearch, queue, name])
  useEffect(() => {
    if (status.pausedUntil === null) return
    const timer = setInterval(() => tick((n) => n + 1), 1000)
    return () => clearInterval(timer)
  }, [status.pausedUntil])

  const run = (text: string) => {
    if (!text.trim()) return
    setAsked(text)
    onChange(null)
    void queue.search(text)
  }
  const searching = state.status === 'loading'
  const offerSearch = compact && !searchOpen
  return (
    <div className="spotify-picker">
      {searchOpen && (
        <div className="spotify-picker-form">
          <Field label="Search Spotify">
            <Input value={query} maxLength={100} onChange={(event) => setQuery(event.target.value)}
              onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); event.stopPropagation(); run(query) } }} />
          </Field>
          <Button type="button" variant="outline" loading={searching} onClick={() => run(query)} disabled={!query.trim()}>Search</Button>
        </div>
      )}
      <p className="spotify-picker-status" role="status">{suggestionMessage(state, asked, queue.secondsUntilResume())}</p>
      {state.status === 'ready' && state.candidates.length > 0 && (
        <SpotifyCandidateList name={name} candidates={state.candidates} value={value} groupName={group} legend={`Spotify suggestions for ${asked.trim()}`}
          onChange={onChange} />
      )}
      {offerSearch && (
        <div className="spotify-actions">
          {(state.status === 'idle' || state.status === 'queued' || state.status === 'failed') && (
            <Button type="button" variant="outline" size="sm" loading={searching} onClick={() => run(asked)}>
              {state.status === 'failed' ? 'Try Spotify again' : 'Find on Spotify'}
            </Button>
          )}
          <Button type="button" variant="ghost" size="sm" onClick={() => setSearchOpen(true)}>Search with another spelling</Button>
        </div>
      )}
    </div>
  )
}
