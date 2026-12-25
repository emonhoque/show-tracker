'use client'

import { useEffect, useId, useMemo, useRef, useState } from 'react'
import Link from '@/components/PressLink'
import { ExternalLink } from 'lucide-react'
import { AppleMusicIcon } from '@/components/AppleMusicIcon'
import { AppleCandidateList } from '@/components/AppleMusicArtistPicker'
import { NotOnPlatform } from '@/components/artists/NotOnPlatform'
import { Alert } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { ConfirmDialog } from '@/components/ui/confirm-dialog'
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Field } from '@/components/ui/form'
import { Input } from '@/components/ui/input'
import { SegmentedControl } from '@/components/ui/segmented-control'
import {
  appleFailureMessage, appleSearchClient, isAppleMusicArtistUrl, type AppleMusicCandidate, type AppleSearchFailure,
} from '@/lib/apple-music'
import { parseAppleMusicArtistInput } from '@/lib/artist-link-input'
import { artistPath, type ArtistIdentity } from '@/lib/entities'
import './apple-music-picker.css'

// MAINT-20 (20C): link, change or unlink an artist's Apple Music profile, one artist at a time. Administrators only (the
// route checks on the server and the database checks again; this dialog is offered to administrators). It is its own dialog,
// like the Spotify one, so an Apple Music write never mixes with unsaved edits of the name or note. Linking keeps the
// artist, its shows and every record that refers to it; it never renames the artist, never changes Spotify or artwork and
// never starts release tracking. Apple Music here is a profile link only. The profile is chosen by searching Apple Music, or by
// pasting its link or artist number: the matched artist is shown for confirmation before anything is saved.

type Search =
  | { status: 'idle' }
  | { status: 'loading' }
  | { status: 'ready'; candidates: AppleMusicCandidate[]; asked: string }
  | { status: 'failed'; reason: AppleSearchFailure; seconds: number }

export function ArtistAppleMusicDialog({ open, onOpenChange, artist, onDone }: {
  open: boolean
  onOpenChange: (open: boolean) => void
  artist: ArtistIdentity
  /** Called with the updated artist and a sentence describing what changed. */
  onDone: (artist: ArtistIdentity, message: string) => void
}) {
  // Remount for each opening so a stale selection or message never carries over.
  return <ArtistAppleMusicForm key={`${open}-${artist.id}`} open={open} onOpenChange={onOpenChange} artist={artist} onDone={onDone} />
}

function ArtistAppleMusicForm({ open, onOpenChange, artist, onDone }: Parameters<typeof ArtistAppleMusicDialog>[0]) {
  const generated = useId()
  const client = useMemo(() => appleSearchClient(), [])
  const linked = Boolean(artist.apple_music_artist_id)
  const [choosing, setChoosing] = useState(!linked)
  const [mode, setMode] = useState<'search' | 'url'>('search')
  const [query, setQuery] = useState(artist.artist_name)
  const [search, setSearch] = useState<Search>({ status: 'idle' })
  const [selected, setSelected] = useState<AppleMusicCandidate | null>(null)
  const [url, setUrl] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [holder, setHolder] = useState<{ id: string; artist_name: string } | null>(null)
  const [confirmUnlink, setConfirmUnlink] = useState(false)
  const started = useRef(false)

  const pasted = useMemo(() => (url.trim() ? parseAppleMusicArtistInput(url) : null), [url])
  const [checking, setChecking] = useState(false)
  const [previewed, setPreviewed] = useState<AppleMusicCandidate | null>(null)
  // A rate limit says how long to wait: count it down, and keep Search disabled until then.
  const secondsLeft = search.status === 'failed' ? search.seconds : 0
  const waiting = search.status === 'failed' && search.seconds > 0
  useEffect(() => {
    if (!waiting) return
    const timer = setInterval(() => setSearch((current) => (current.status === 'failed' && current.seconds > 0 ? { ...current, seconds: current.seconds - 1 } : current)), 1000)
    return () => clearInterval(timer)
  }, [waiting])

  const run = async (text: string) => {
    if (!text.trim()) return
    setSelected(null)
    setError('')
    setHolder(null)
    setSearch({ status: 'loading' })
    const outcome = await client.search(text, 'interactive')
    if (outcome.ok) setSearch({ status: 'ready', candidates: outcome.candidates, asked: text })
    else setSearch({ status: 'failed', reason: outcome.reason, seconds: outcome.retryAfter ?? 0 })
  }
  // The administrator asked for this by opening the dialog on an unlinked artist: search for the name straight away.
  useEffect(() => {
    if (started.current || linked || artist.apple_music_absent) return
    started.current = true
    void run(artist.artist_name)
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once per opening
  }, [])

  const chosen = mode === 'search' ? selected : previewed
  const heldElsewhere = chosen?.show_tracker && chosen.show_tracker.id !== artist.id ? chosen.show_tracker : null
  const alreadyThis = chosen?.id === artist.apple_music_artist_id && linked

  // Asks the server who the pasted link or number names. Nothing is saved; the match is shown for confirmation.
  const check = async () => {
    if (!pasted?.ok) return
    setChecking(true)
    setError('')
    setHolder(null)
    setPreviewed(null)
    try {
      const response = await fetch(`/api/artists/${artist.id}/apple-music/preview`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ input: url }),
      })
      const data = await response.json().catch(() => ({})) as { preview?: AppleMusicCandidate; error?: string; retry_after?: number }
      if (!response.ok || !data.preview) {
        setError(response.status === 429 ? appleFailureMessage('rate-limited', data.retry_after ?? 0) : data.error || 'Could not check that Apple Music profile.')
        return
      }
      setPreviewed(data.preview)
    } catch {
      setError('Could not reach Show Tracker. Check your connection and try again.')
    } finally {
      setChecking(false)
    }
  }

  const submit = async (body: Record<string, unknown>) => {
    setBusy(true)
    setError('')
    setHolder(null)
    try {
      const response = await fetch(`/api/artists/${artist.id}/apple-music`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ expected_apple_music_id: artist.apple_music_artist_id, ...body }),
      })
      const data = await response.json().catch(() => ({})) as { artist?: ArtistIdentity; outcome?: string; apple_name?: string; error?: string; holder?: { id: string; artist_name: string }; retry_after?: number }
      if (!response.ok || !data.artist) {
        if (data.holder) setHolder(data.holder)
        setError(response.status === 429 ? appleFailureMessage('rate-limited', data.retry_after ?? 0) : data.error || 'Could not update the Apple Music profile.')
        return
      }
      const spelling = data.apple_name && data.apple_name.trim().toLowerCase() !== data.artist.artist_name.trim().toLowerCase()
        ? ` Apple Music spells the name “${data.apple_name}”; the name here is unchanged.` : ''
      onDone(data.artist, data.outcome === 'unlinked'
        ? 'Apple Music profile removed. Spotify, artwork and everything else are unchanged.'
        : `Linked to Apple Music.${spelling}`)
      onOpenChange(false)
    } catch {
      setError('Could not reach Show Tracker. Check your connection and try again.')
    } finally {
      setBusy(false)
      setConfirmUnlink(false)
    }
  }

  const canLink = Boolean(chosen) && !checking && !heldElsewhere && !alreadyThis
  const link = () => {
    if (mode === 'search' && selected) void submit({ apple_music_id: selected.id })
    else if (mode === 'url' && previewed && pasted?.ok && pasted.id === previewed.id) void submit({ url })
  }

  const status = search.status === 'loading' ? 'Searching Apple Music…'
    : search.status === 'ready'
      ? search.candidates.length
        ? `${search.candidates.length} result${search.candidates.length === 1 ? '' : 's'} from Apple Music. Open a profile to check it, then choose the right one, or none.`
        : `Apple Music found no artists for “${search.asked.trim()}”. Try another spelling, or paste the artist’s link.`
      : search.status === 'failed' ? appleFailureMessage(search.reason, secondsLeft) : ''

  return (
    <>
    <Dialog open={open} onOpenChange={(next) => { if (!busy) onOpenChange(next) }}>
      <DialogContent size="complex" busy={busy}>
        <DialogHeader>
          <DialogTitle>Apple Music profile for {artist.artist_name}</DialogTitle>
          <DialogDescription>
            {linked
              ? 'This artist is linked to Apple Music. Change the profile, or remove the link. Spotify and release tracking are not affected.'
              : 'Choose the Apple Music profile for this artist, or paste its link. This is a profile link only: its shows, follows and history stay with it, its name is not changed and release tracking is not turned on.'}
          </DialogDescription>
        </DialogHeader>
        <DialogBody>
          {!linked && <NotOnPlatform artist={artist} platform="apple" disabled={busy} onDone={(updated, message) => { onDone(updated, message); onOpenChange(false) }} />}
          {linked && (
            <div className="apple-picker">
              <p className="apple-picker-note">
                Linked profile:{' '}
                {isAppleMusicArtistUrl(artist.apple_music_url)
                  ? <a className="apple-link" href={artist.apple_music_url} target="_blank" rel="noopener noreferrer"><AppleMusicIcon />Open on Apple Music</a>
                  : artist.apple_music_artist_id}
              </p>
              <div className="apple-actions">
                {!choosing && <Button variant="outline" onClick={() => setChoosing(true)}>Choose a different profile</Button>}
                <Button variant="outline" onClick={() => setConfirmUnlink(true)} disabled={busy}>Remove Apple Music link</Button>
              </div>
            </div>
          )}
          {choosing && (
            <div className="apple-picker">
              <SegmentedControl label="How to choose the profile" value={mode} onValueChange={(next) => { setMode(next); setError(''); setHolder(null) }}
                options={[{ value: 'search', label: 'Search Apple Music' }, { value: 'url', label: 'Paste a link or number' }]} className="w-full" />
              {mode === 'search' ? (
                <>
                  <div className="apple-picker-form">
                    <Field label="Search Apple Music">
                      <Input value={query} maxLength={100} onChange={(event) => setQuery(event.target.value)}
                        onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); event.stopPropagation(); void run(query) } }} />
                    </Field>
                    <Button type="button" variant="outline" loading={search.status === 'loading'} onClick={() => void run(query)}
                      disabled={!query.trim() || secondsLeft > 0}>Search</Button>
                  </div>
                  <p className="apple-picker-status" role="status">{status}</p>
                  {search.status === 'ready' && search.candidates.length > 0 && (
                    <AppleCandidateList name={artist.artist_name} candidates={search.candidates} value={selected?.id ?? null} groupName={`apple-${generated}`}
                      legend={`Apple Music results for ${search.asked.trim()}`} ownerId={artist.id}
                      onChange={(candidate) => { setSelected(candidate); setError(''); setHolder(null) }} />
                  )}
                  {selected && (
                    <p className="apple-picker-note">
                      {selected.name.trim().toLowerCase() !== artist.artist_name.trim().toLowerCase() && <>Apple Music spells this “{selected.name}”. The name here stays “{artist.artist_name}”; rename the artist in Edit artist if you want. </>}
                      {alreadyThis && <>This artist is already linked to that profile.</>}
                    </p>
                  )}
                </>
              ) : (
                <>
                  <div className="apple-picker-form">
                    <Field label="Apple Music artist link or number" description="For example https://music.apple.com/us/artist/artist-name/123456789, or just 123456789. Any country works. The link itself is not opened by Show Tracker: only its artist number is checked with Apple.">
                      <Input value={url} maxLength={500} inputMode="url" autoComplete="off" spellCheck={false} placeholder="https://music.apple.com/us/artist/…"
                        aria-invalid={pasted ? !pasted.ok : undefined} onChange={(event) => { setUrl(event.target.value); setPreviewed(null); setError(''); setHolder(null) }}
                        onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); event.stopPropagation(); if (pasted?.ok && !checking) void check() } }} />
                    </Field>
                    <Button type="button" variant="outline" loading={checking} onClick={() => void check()} disabled={!pasted?.ok}>Check</Button>
                  </div>
                  <p className="apple-picker-status" role="status">
                    {pasted && !pasted.ok ? pasted.error
                      : checking ? 'Checking Apple Music…'
                      : previewed ? 'This is the artist Apple Music returned for that link. Check it is the right one, then confirm.'
                      : pasted?.ok ? `Artist number ${pasted.id} (country ${pasted.storefront.toUpperCase()}). Choose Check to see which artist that is.` : ''}
                  </p>
                  {previewed && (
                    <AppleCandidateList name={artist.artist_name} candidates={[previewed]} value={previewed.id} groupName={`apple-paste-${generated}`}
                      legend="The Apple Music artist your link names" ownerId={artist.id} onChange={() => undefined} />
                  )}
                  {previewed && previewed.name.trim().toLowerCase() !== artist.artist_name.trim().toLowerCase() && (
                    <p className="apple-picker-note">Apple Music spells this “{previewed.name}”. The name here stays “{artist.artist_name}”.</p>
                  )}
                  {alreadyThis && <p className="apple-picker-note">This artist is already linked to that profile.</p>}
                </>
              )}
            </div>
          )}
        </DialogBody>
        <DialogFooter error={holder
          ? <Alert tone="danger">Another artist already uses that Apple Music profile: <Link className="apple-link" href={artistPath(holder)}>{holder.artist_name}<ExternalLink aria-hidden="true" /></Link>. Nothing was changed.</Alert>
          : error}>
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)} disabled={busy}>Cancel</Button>
          {choosing && (
            <Button type="button" onClick={link} loading={busy && !confirmUnlink} disabled={!canLink}>
              {linked ? 'Switch to this profile' : 'Link this artist'}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
      <ConfirmDialog open={confirmUnlink} onOpenChange={setConfirmUnlink}
        title={`Remove the Apple Music link for ${artist.artist_name}?`}
        description="Only the Apple Music profile link is removed. The artist, its Spotify profile, artwork, shows, lineups, attendance, release tracking and the releases already stored (with any Apple Music release links they hold) are kept. You can link an Apple Music profile again at any time."
        confirmLabel="Remove link" loadingLabel="Removing…" loading={busy} error={error}
        onConfirm={() => void submit({ unlink: true })} />
    </>
  )
}
