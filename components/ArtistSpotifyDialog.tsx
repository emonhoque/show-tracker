'use client'

import { useState } from 'react'
import Link from 'next/link'
import { Alert } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { CheckboxField } from '@/components/ui/form'
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { SpotifyArtistPicker, useSuggestionQueue } from '@/components/SpotifyArtistPicker'
import { SpotifyIcon } from '@/components/SpotifyIcon'
import './spotify-picker.css'
import { artistPath, isSpotifyArtistUrl, isSpotifyImageUrl, type ArtistIdentity } from '@/lib/entities'
import type { SpotifyCandidate } from '@/lib/spotify-suggestions'

// MAINT-18 (18C, 18D): link an artist to a Spotify profile, or refresh a linked artist's Spotify details. Administrators
// only (the route checks on the server; this dialog is offered to administrators). It is its own dialog, not part of Edit
// artist, so a Spotify write never mixes with unsaved edits of the name or note. Linking keeps the artist, its shows and
// every record that refers to it; it never renames the artist and never starts release tracking.

export interface SpotifyLinkResult {
  artist: ArtistIdentity
  spotify_name: string
  artwork: 'set' | 'unchanged' | 'kept-upload' | 'kept-no-image'
}

const ARTWORK_NOTE: Record<SpotifyLinkResult['artwork'], string> = {
  set: 'Artwork was updated from Spotify.',
  unchanged: 'Artwork is already Spotify’s current image.',
  'kept-upload': 'The uploaded artwork was kept.',
  'kept-no-image': 'Spotify has no artwork for this artist, so the existing artwork was kept.',
}

export function describeLink(result: SpotifyLinkResult, linked: boolean): string {
  const spelling = result.spotify_name.trim().toLowerCase() === result.artist.artist_name.trim().toLowerCase() ? '' : ` Spotify spells the name “${result.spotify_name}”; the name here is unchanged.`
  return `${linked ? 'Linked to Spotify.' : 'Spotify details refreshed.'} ${ARTWORK_NOTE[result.artwork]}${spelling}`
}

export function ArtistSpotifyDialog({ open, onOpenChange, artist, onDone }: {
  open: boolean
  onOpenChange: (open: boolean) => void
  artist: ArtistIdentity
  /** Called with the updated artist and a sentence describing what changed. */
  onDone: (artist: ArtistIdentity, message: string) => void
}) {
  // Remount for each opening so a stale selection or message never carries over.
  return <ArtistSpotifyForm key={`${open}-${artist.id}`} open={open} onOpenChange={onOpenChange} artist={artist} onDone={onDone} />
}

function ArtistSpotifyForm({ open, onOpenChange, artist, onDone }: Parameters<typeof ArtistSpotifyDialog>[0]) {
  const queue = useSuggestionQueue()
  const linked = Boolean(artist.spotify_id)
  const [choosing, setChoosing] = useState(!linked)
  const [selected, setSelected] = useState<SpotifyCandidate | null>(null)
  const [replaceUpload, setReplaceUpload] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [holder, setHolder] = useState<{ id: string; artist_name: string } | null>(null)

  const hasUpload = Boolean(artist.image_url) && !isSpotifyImageUrl(artist.image_url)
  const heldElsewhere = selected?.show_tracker && selected.show_tracker.id !== artist.id ? selected.show_tracker : null
  const alreadyThis = selected?.show_tracker?.id === artist.id

  const submit = async (body: Record<string, unknown>, wasLinked: boolean) => {
    setBusy(true)
    setError('')
    setHolder(null)
    try {
      const response = await fetch(`/api/artists/${artist.id}/spotify`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ expected_spotify_id: artist.spotify_id, expected_image_url: artist.image_url, ...(replaceUpload && hasUpload ? { replace_artwork: true } : {}), ...body }),
      })
      const data = await response.json().catch(() => ({})) as Partial<SpotifyLinkResult> & { error?: string; holder?: { id: string; artist_name: string } }
      if (!response.ok || !data.artist) {
        if (data.holder) setHolder(data.holder)
        setError(data.error || 'Could not update the artist from Spotify.')
        return
      }
      onDone(data.artist, describeLink(data as SpotifyLinkResult, !wasLinked || body.refresh !== true))
      onOpenChange(false)
    } catch {
      setError('Could not reach Show Tracker. Check your connection and try again.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={(next) => { if (!busy) onOpenChange(next) }}>
      <DialogContent size="complex" busy={busy}>
        <DialogHeader>
          <DialogTitle>Spotify profile for {artist.artist_name}</DialogTitle>
          <DialogDescription>
            {linked
              ? 'This artist is linked to Spotify. Refresh to fetch Spotify’s current artwork, or choose a different profile.'
              : 'Choose the Spotify profile for this artist. Its shows, follows and history stay with it, and its name is not changed.'}
          </DialogDescription>
        </DialogHeader>
        <DialogBody>
          {linked && (
            <div className="spotify-picker">
              <p className="spotify-picker-note">
                Linked profile:{' '}
                {isSpotifyArtistUrl(artist.spotify_url)
                  ? <a className="spotify-link" href={artist.spotify_url} target="_blank" rel="noopener noreferrer"><SpotifyIcon />Open on Spotify</a>
                  : artist.spotify_id}
              </p>
              {hasUpload && (
                <CheckboxField label="Replace the uploaded artwork with Spotify’s" description="Off by default: an uploaded image is kept."
                  checked={replaceUpload} onChange={(event) => setReplaceUpload(event.target.checked)} />
              )}
              <div className="spotify-actions">
                <Button onClick={() => void submit({ refresh: true }, true)} loading={busy && !choosing}>Refresh Spotify details</Button>
                {!choosing && <Button variant="outline" onClick={() => setChoosing(true)}>Choose a different profile</Button>}
              </div>
            </div>
          )}
          {choosing && (
            <>
              <SpotifyArtistPicker name={artist.artist_name} queue={queue} value={selected?.id ?? null} onChange={(candidate) => { setSelected(candidate); setError(''); setHolder(null) }} autoSearch />
              {selected && (
                <p className="spotify-picker-note">
                  {selected.name.trim().toLowerCase() !== artist.artist_name.trim().toLowerCase() && <>Spotify spells this “{selected.name}”. The name here stays “{artist.artist_name}”; rename the artist in Edit artist if you want. </>}
                  {hasUpload && !linked && <>The uploaded artwork is kept unless you choose to replace it. </>}
                  {heldElsewhere && <>This Spotify profile already belongs to <Link className="spotify-link" href={artistPath(heldElsewhere)}>{heldElsewhere.artist_name}</Link>. Open that artist instead of creating a second one.</>}
                  {alreadyThis && <>This artist is already linked to that profile.</>}
                </p>
              )}
              {hasUpload && !linked && (
                <CheckboxField label="Replace the uploaded artwork with Spotify’s" description="Off by default: an uploaded image is kept."
                  checked={replaceUpload} onChange={(event) => setReplaceUpload(event.target.checked)} />
              )}
            </>
          )}
        </DialogBody>
        <DialogFooter error={holder
          ? <Alert tone="danger">Another artist already uses that Spotify profile: <Link className="spotify-link" href={artistPath(holder)}>{holder.artist_name}</Link>. Nothing was changed.</Alert>
          : error}>
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)} disabled={busy}>Cancel</Button>
          {choosing && (
            <Button type="button" onClick={() => selected && void submit({ spotify_id: selected.id }, false)} loading={busy} disabled={!selected || Boolean(heldElsewhere) || alreadyThis}>
              {linked ? 'Switch to this profile' : 'Link this artist'}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
