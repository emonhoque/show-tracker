'use client'

import { useEffect, useMemo, useState } from 'react'
import Link from '@/components/PressLink'
import { ExternalLink } from 'lucide-react'
import { SoundCloudIcon } from '@/components/SoundCloudIcon'
import { NotOnPlatform } from '@/components/artists/NotOnPlatform'
import { Alert } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { ConfirmDialog } from '@/components/ui/confirm-dialog'
import { Dialog, DialogBody, DialogContent, DialogFooter } from '@/components/ui/dialog'
import { ServiceHeader, type ServicePanelProps } from '@/components/artists/ServiceWindow'
import { Field } from '@/components/ui/form'
import { Input } from '@/components/ui/input'
import { artistPath, type ArtistIdentity } from '@/lib/entities'
import { isSoundCloudProfileUrl, parseSoundCloudProfileUrl } from '@/lib/soundcloud'
import './apple-music-picker.css'

// FT-0124: link, change or unlink an artist's SoundCloud profile by pasting its link. Administrators only (the route checks on
// the server and the database checks again; this dialog is offered to administrators). A profile link only: Show Tracker never
// opens the link or asks SoundCloud anything, and linking changes nothing else about the artist. The layout classes come from
// the Apple Music dialog, which has the same shape.

export function ArtistSoundCloudDialog({ open, onOpenChange, artist, proposed, onDone }: {
  open: boolean
  onOpenChange: (open: boolean) => void
  artist: ArtistIdentity
  /** A link to begin with: what a correction proposes. */
  proposed?: string | null
  /** Called with the updated artist and a sentence describing what changed. */
  onDone: (artist: ArtistIdentity, message: string) => void
}) {
  const [busy, setBusy] = useState(false)
  // The panel is mounted afresh for each opening, so a stale entry or message never carries over.
  return (
    <Dialog open={open} onOpenChange={(next) => { if (!busy) onOpenChange(next) }}>
      <DialogContent size="complex" busy={busy}>
        <ArtistSoundCloudPanel key={artist.id} artist={artist} proposed={proposed} onDone={onDone} onClose={() => onOpenChange(false)} onBusy={setBusy} />
      </DialogContent>
    </Dialog>
  )
}

export function ArtistSoundCloudPanel({ artist, proposed, onDone, onClose, stepped, onBusy }: ServicePanelProps<ArtistIdentity, ArtistIdentity>) {
  const current = isSoundCloudProfileUrl(artist.soundcloud_url) ? artist.soundcloud_url : null
  const [url, setUrl] = useState(proposed ?? '')
  const [busy, setBusy] = useState(false)
  useEffect(() => { onBusy?.(busy); return () => onBusy?.(false) }, [busy, onBusy])
  const [error, setError] = useState('')
  const [holder, setHolder] = useState<{ id: string; artist_name: string } | null>(null)
  const [confirmUnlink, setConfirmUnlink] = useState(false)

  const pasted = useMemo(() => (url.trim() ? parseSoundCloudProfileUrl(url) : null), [url])
  const alreadyThis = pasted?.ok === true && pasted.url === current
  const canLink = pasted?.ok === true && !alreadyThis

  const submit = async (body: Record<string, unknown>) => {
    setBusy(true)
    setError('')
    setHolder(null)
    try {
      const response = await fetch(`/api/artists/${artist.id}/soundcloud`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ expected_soundcloud_url: current, ...body }),
      })
      const data = await response.json().catch(() => ({})) as { artist?: ArtistIdentity; outcome?: string; error?: string; holder?: { id: string; artist_name: string } }
      if (!response.ok || !data.artist) {
        if (data.holder) setHolder(data.holder)
        setError(data.error || 'Could not update the SoundCloud profile.')
        return
      }
      onDone(data.artist, data.outcome === 'unlinked'
        ? 'SoundCloud profile removed. Spotify, Apple Music and everything else are unchanged.'
        : 'SoundCloud profile saved.')
      onClose()
    } catch {
      setError('Could not reach Show Tracker. Check your connection and try again.')
    } finally {
      setBusy(false)
      setConfirmUnlink(false)
    }
  }
  const link = () => { if (canLink && pasted?.ok) void submit({ url: pasted.url }) }

  return (
    <>
      <ServiceHeader title="SoundCloud" artistName={artist.artist_name} onBack={stepped ? () => { if (!busy) onClose() } : undefined} />
          <DialogBody>
            <div className="apple-picker">
              {current && (
                <p className="apple-picker-note">
                  Linked profile:{' '}
                  <a className="apple-link" href={current} target="_blank" rel="noopener noreferrer"><SoundCloudIcon />Open on SoundCloud</a>
                </p>
              )}
              <Field label="SoundCloud profile link" description="For example https://soundcloud.com/artist-name. A track or playlist link is not a profile.">
                <Input value={url} maxLength={500} inputMode="url" autoComplete="off" spellCheck={false} placeholder="https://soundcloud.com/…"
                  aria-invalid={pasted ? !pasted.ok : undefined} onChange={(event) => { setUrl(event.target.value); setError(''); setHolder(null) }}
                  onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); event.stopPropagation(); if (canLink && !busy) link() } }} />
              </Field>
              {pasted && !pasted.ok && <p className="apple-picker-status" role="status">{pasted.error}</p>}
              {pasted?.ok && !alreadyThis && <p className="apple-picker-status" role="status">Will be saved as {pasted.url}</p>}
              {alreadyThis && <p className="apple-picker-note">This artist already has that link.</p>}
              {current && (
                <div className="apple-actions">
                  <Button variant="outline" onClick={() => setConfirmUnlink(true)} disabled={busy}>Remove SoundCloud link</Button>
                </div>
              )}
              {!current && <NotOnPlatform artist={artist} platform="soundcloud" disabled={busy} onDone={(updated, message) => { onDone(updated, message); onClose() }} />}
            </div>
          </DialogBody>
          <DialogFooter error={holder
            ? <Alert tone="danger">Another artist already uses that SoundCloud profile: <Link className="apple-link" href={artistPath(holder)}>{holder.artist_name}<ExternalLink aria-hidden="true" /></Link>. Nothing was changed.</Alert>
            : error}>
            <Button type="button" variant="outline" onClick={onClose} disabled={busy}>{stepped ? 'Back' : 'Cancel'}</Button>
            <Button type="button" onClick={link} loading={busy && !confirmUnlink} disabled={!canLink}>
              {current ? 'Change link' : 'Save link'}
            </Button>
          </DialogFooter>
      <ConfirmDialog open={confirmUnlink} onOpenChange={setConfirmUnlink}
        title={`Remove the SoundCloud link for ${artist.artist_name}?`}
        description="Only the SoundCloud profile link is removed. The artist, its other profiles, artwork, shows and release tracking are kept."
        confirmLabel="Remove link" loadingLabel="Removing…" loading={busy} error={error}
        onConfirm={() => void submit({ unlink: true })} />
    </>
  )
}
