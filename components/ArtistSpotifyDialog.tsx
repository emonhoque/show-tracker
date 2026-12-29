'use client'

import { useEffect, useId, useMemo, useState } from 'react'
import Link from '@/components/PressLink'
import { Alert } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { ConfirmDialog } from '@/components/ui/confirm-dialog'
import { CheckboxField, Field, FieldDescription } from '@/components/ui/form'
import { Input } from '@/components/ui/input'
import { SegmentedControl } from '@/components/ui/segmented-control'
import { Dialog, DialogBody, DialogContent, DialogFooter } from '@/components/ui/dialog'
import { ServiceHeader, type ServicePanelProps } from '@/components/artists/ServiceWindow'
import { NotOnPlatform } from '@/components/artists/NotOnPlatform'
import { SpotifyArtistPicker, SpotifyCandidateList, useSuggestionQueue } from '@/components/SpotifyArtistPicker'
import { SpotifyIcon } from '@/components/SpotifyIcon'
import './spotify-picker.css'
// The "not on a service" mark is styled with the other services' picker (NotOnPlatform).
import './apple-music-picker.css'
import { artistPath, isSpotifyArtistUrl, isSpotifyImageUrl, type ArtistIdentity } from '@/lib/entities'
import { parseSpotifyArtistInput } from '@/lib/artist-link-input'
import { useAdminStatus } from '@/lib/hooks/use-admin-status'
import type { SpotifyCandidate } from '@/lib/spotify-suggestions'

// MAINT-18 (18C, 18D): link an artist to a Spotify profile, or refresh a linked artist's Spotify details. Any member may
// (MIG-081; the route and the database check on the server). It is its own dialog, not part of Edit
// artist, so a Spotify write never mixes with unsaved edits of the name or note. Linking keeps the artist, its shows and
// every record that refers to it; it never renames the artist and never starts release tracking. The profile is chosen by
// searching Spotify by name, or by pasting its link, Spotify URI or ID: the matched artist is shown for confirmation before
// anything is saved. Removing the link is for administrators (the route and the database check) and removes only the link.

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

export function ArtistSpotifyDialog({ open, onOpenChange, artist, proposed, onDone }: {
  open: boolean
  onOpenChange: (open: boolean) => void
  artist: ArtistIdentity
  /** A link to begin with: what a correction proposes. */
  proposed?: string | null
  /** Called with the updated artist and a sentence describing what changed. */
  onDone: (artist: ArtistIdentity, message: string) => void
}) {
  const [busy, setBusy] = useState(false)
  // The panel is mounted afresh for each opening, so a stale selection or message never carries over.
  return (
    <Dialog open={open} onOpenChange={(next) => { if (!busy) onOpenChange(next) }}>
      <DialogContent size="complex" busy={busy}>
        <ArtistSpotifyPanel key={artist.id} artist={artist} proposed={proposed} onDone={onDone} onClose={() => onOpenChange(false)} onBusy={setBusy} />
      </DialogContent>
    </Dialog>
  )
}

export function ArtistSpotifyPanel({ artist, proposed, onDone, onClose, stepped, onBusy }: ServicePanelProps<ArtistIdentity, ArtistIdentity>) {
  const queue = useSuggestionQueue()
  const generated = useId()
  const { profile } = useAdminStatus()
  const isAdmin = profile?.is_admin === true
  const linked = Boolean(artist.spotify_id)
  const [choosing, setChoosing] = useState(!linked || Boolean(proposed))
  const [mode, setMode] = useState<'search' | 'paste'>(proposed ? 'paste' : 'search')
  const [pasted, setPasted] = useState(proposed ?? '')
  const [checking, setChecking] = useState(false)
  const [confirmUnlink, setConfirmUnlink] = useState(false)
  const [selected, setSelected] = useState<SpotifyCandidate | null>(null)
  const [replaceUpload, setReplaceUpload] = useState(false)
  const [busy, setBusy] = useState(false)
  useEffect(() => { onBusy?.(busy); return () => onBusy?.(false) }, [busy, onBusy])
  const [error, setError] = useState('')
  const [holder, setHolder] = useState<{ id: string; artist_name: string } | null>(null)

  // What the pasted text names, read here so the person sees at once what was understood. The server repeats the check.
  const parsedPaste = useMemo(() => (pasted.trim() ? parseSpotifyArtistInput(pasted) : null), [pasted])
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
      onClose()
    } catch {
      setError('Could not reach Show Tracker. Check your connection and try again.')
    } finally {
      setBusy(false)
    }
  }

  // Asks the server who the pasted link, URI or ID names. Nothing is saved; the match is shown for confirmation.
  const check = async () => {
    if (!parsedPaste?.ok) return
    setChecking(true)
    setError('')
    setHolder(null)
    setSelected(null)
    try {
      const response = await fetch(`/api/artists/${artist.id}/spotify/preview`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ input: pasted }),
      })
      const data = await response.json().catch(() => ({})) as { preview?: SpotifyCandidate; error?: string }
      if (!response.ok || !data.preview) {
        setError(data.error || 'Could not check that Spotify profile.')
        return
      }
      setSelected(data.preview)
    } catch {
      setError('Could not reach Show Tracker. Check your connection and try again.')
    } finally {
      setChecking(false)
    }
  }

  const unlink = async () => {
    setBusy(true)
    setError('')
    try {
      const response = await fetch(`/api/artists/${artist.id}/spotify/unlink`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ expected_spotify_id: artist.spotify_id }),
      })
      const data = await response.json().catch(() => ({})) as { artist?: ArtistIdentity; tracking_stopped?: boolean; error?: string }
      if (!response.ok || !data.artist) {
        setError(data.error || 'Could not remove the Spotify link.')
        return
      }
      onDone(data.artist, `Spotify link removed.${data.tracking_stopped ? ' Release tracking stopped.' : ''} The artist, its shows, releases and artwork are unchanged.`)
      setConfirmUnlink(false)
      onClose()
    } catch {
      setError('Could not reach Show Tracker. Check your connection and try again.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <ServiceHeader title="Spotify" artistName={artist.artist_name} onBack={stepped ? () => { if (!busy) onClose() } : undefined} />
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
                {isAdmin && <Button variant="outline" onClick={() => { setError(''); setConfirmUnlink(true) }} disabled={busy}>Remove Spotify link</Button>}
              </div>
            </div>
          )}
          {choosing && (
            <>
              <SegmentedControl label="How to choose the profile" value={mode} onValueChange={(next) => { setMode(next); setSelected(null); setError(''); setHolder(null) }}
                options={[{ value: 'search', label: 'Search' }, { value: 'paste', label: 'Paste link' }]} className="w-full" />
              {mode === 'search' ? (
                <SpotifyArtistPicker name={artist.artist_name} queue={queue} value={selected?.id ?? null} onChange={(candidate) => { setSelected(candidate); setError(''); setHolder(null) }} autoSearch={!artist.spotify_absent} />
              ) : (
                <div className="spotify-picker">
                  <div className="spotify-picker-form">
                    <Field label="Spotify artist link or ID">
                      <Input value={pasted} aria-describedby={`spotify-paste-help-${generated}`} maxLength={500} inputMode="url" autoComplete="off" spellCheck={false} placeholder="https://open.spotify.com/artist/…"
                        aria-invalid={parsedPaste ? !parsedPaste.ok : undefined}
                        onChange={(event) => { setPasted(event.target.value); setSelected(null); setError(''); setHolder(null) }}
                        onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); event.stopPropagation(); if (parsedPaste?.ok && !checking) void check() } }} />
                    </Field>
                    <Button type="button" variant="outline" loading={checking} onClick={() => void check()} disabled={!parsedPaste?.ok}>Check</Button>
                  </div>
                  {/* Under both, so the button stands beside the field and not at the end of this text. */}
                  <FieldDescription id={`spotify-paste-help-${generated}`}>
                    For example https://open.spotify.com/artist/… , spotify:artist:… or the 22-character artist ID. The link itself is not opened by Show Tracker: only its artist ID is checked with Spotify.
                  </FieldDescription>
                  <p className="spotify-picker-status" role="status">
                    {parsedPaste && !parsedPaste.ok ? parsedPaste.error
                      : checking ? 'Checking Spotify…'
                      : selected ? 'This is the artist Spotify returned for that link. Check it is the right one, then confirm.'
                      : parsedPaste?.ok ? 'Choose Check to see which artist that is.' : ''}
                  </p>
                  {selected && <SpotifyCandidateList name={artist.artist_name} candidates={[selected]} value={selected.id} groupName={`spotify-paste-${generated}`} legend="The Spotify artist your link names" onChange={() => undefined} />}
                </div>
              )}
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
          {/* FT-0383, MIG-141: administrators may say the artist is not on Spotify; linking a profile takes the mark away. */}
          {!linked && isAdmin && <NotOnPlatform artist={artist} platform="spotify" disabled={busy} onDone={(updated, message) => { onDone(updated, message); onClose() }} />}
        </DialogBody>
        <DialogFooter error={holder
          ? <Alert tone="danger">Another artist already uses that Spotify profile: <Link className="spotify-link" href={artistPath(holder)}>{holder.artist_name}</Link>. Nothing was changed.</Alert>
          : error}>
          <Button type="button" variant="outline" onClick={onClose} disabled={busy}>{stepped ? 'Back' : 'Cancel'}</Button>
          {choosing && (
            <Button type="button" onClick={() => selected && void submit({ spotify_id: selected.id }, false)} loading={busy && !confirmUnlink} disabled={!selected || checking || Boolean(heldElsewhere) || alreadyThis}>
              {linked ? 'Switch to this profile' : 'Link this artist'}
            </Button>
          )}
        </DialogFooter>
      <ConfirmDialog open={confirmUnlink} onOpenChange={setConfirmUnlink}
        title={`Remove the Spotify link for ${artist.artist_name}?`}
        description={`Only the Spotify link is removed. The artist, its shows, lineups, attendance, follows, Apple Music profile, artwork and the releases already stored all stay as they are.${artist.is_active ? ' Release tracking stops, because it needs a Spotify profile.' : ''} You can link a Spotify profile again at any time.`}
        confirmLabel="Remove link" loadingLabel="Removing…" loading={busy} error={error}
        onConfirm={() => void unlink()} />
    </>
  )
}
