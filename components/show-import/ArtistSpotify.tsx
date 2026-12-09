'use client'

import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { SpotifyArtistPicker } from '@/components/SpotifyArtistPicker'
import { type ExistingArtist, type Candidate, type Resolution } from '@/lib/show-import/review'
import { type SpotifyCandidate, type SuggestionQueue } from '@/lib/spotify-suggestions'

// MAINT-18 (18B): the Spotify decision for one package artist during review. Suggestions are loaded for the administrator
// (automatically within the session cap, or on request), and are never chosen for them: a name match is only a label. The
// choices are explicit: use the selected Spotify profile, use the Show Tracker artist that already holds it, create the
// artist without a Spotify profile, or keep the billed name only. The generic chooser (existing record, same as another
// entry) stays in the row beside this.

export function ArtistSpotify({ name, resolution, queue, conflict, onResolve, onUseExisting }: {
  name: string
  resolution: Resolution | null
  queue: SuggestionQueue
  /** The package artist already set to the selected profile, by candidate id; null when free. */
  conflict: (spotifyId: string) => string | null
  onResolve: (resolution: Resolution | null) => void
  onUseExisting: (record: Candidate<ExistingArtist>) => void
}) {
  const [selected, setSelected] = useState<SpotifyCandidate | null>(null)

  if (resolution?.mode === 'spotify') {
    return (
      <div className="import-spotify-chosen">
        <p className="import-muted">
          Will be created with the Spotify profile <strong>{resolution.name}</strong>
          {' '}(<a className="import-link" href={`https://open.spotify.com/artist/${resolution.spotify_id}`} target="_blank" rel="noopener noreferrer">Open on Spotify</a>). Release tracking stays off.
        </p>
        <Button variant="ghost" size="sm" aria-label={`Change the Spotify profile for ${name}`} onClick={() => { setSelected(null); onResolve(null) }}>Change</Button>
      </div>
    )
  }
  if (resolution) return null

  const held = selected?.show_tracker ?? null
  const taken = selected && !held ? conflict(selected.id) : null
  const useSelected = () => {
    if (!selected) return
    if (held) {
      onUseExisting({ id: held.id, artist_name: held.artist_name, disambiguation: null, spotify_id: selected.id, slug: null, image_url: selected.image_url, reason: 'picked' })
      return
    }
    onResolve({ mode: 'spotify', spotify_id: selected.id, name: selected.name, image_url: selected.image_url })
  }

  return (
    <div className="import-spotify">
      <SpotifyArtistPicker name={name} queue={queue} value={selected?.id ?? null} onChange={setSelected} compact />
      {held && <p className="import-note">This Spotify profile is already in Show Tracker as “{held.artist_name}”{held.is_active ? ' (release tracking on)' : ''}. Use that artist so there is one record, not two.</p>}
      {taken && <p className="import-note">Another artist in this package is already set to this profile. Choose “Same as” for this entry instead of creating two artists.</p>}
      <div className="import-actions">
        <Button size="sm" onClick={useSelected} disabled={!selected || Boolean(taken)} aria-label={selected ? `${held ? 'Use the existing artist' : 'Use the selected Spotify profile'} for ${name}` : `Choose a Spotify profile for ${name} first`}>
          {held ? `Use ${held.artist_name}` : 'Use selected Spotify profile'}
        </Button>
        <Button variant="outline" size="sm" aria-label={`Create ${name} without a Spotify profile`} onClick={() => onResolve({ mode: 'new', spotify: false })}>Create without a Spotify profile</Button>
        <Button variant="outline" size="sm" aria-label={`Use the billed name only for ${name}, with no artist record`} onClick={() => onResolve({ mode: 'unlinked' })}>Billed name only</Button>
      </div>
    </div>
  )
}
