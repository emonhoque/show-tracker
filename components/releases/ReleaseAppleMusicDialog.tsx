'use client'

import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { format, parseISO } from 'date-fns'
import { ExternalLink } from 'lucide-react'
import { AppleMusicIcon } from '@/components/AppleMusicIcon'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Field } from '@/components/ui/form'
import { Input } from '@/components/ui/input'
import { appleFailureMessage } from '@/lib/apple-music'
import { isAppleMusicReleaseUrl, parseAppleMusicReleaseUrl } from '@/lib/apple-music-release'
import { readResponse } from '@/lib/read-response'
import { STATUS_LABEL, releaseTypeLabel, type ReleaseCandidateView, type ReleaseCounts, type ReleaseDirectoryRow } from '@/lib/release-apple-music'
import '@/components/apple-music-picker.css'
import './release-management.css'

// MAINT-21 (21E): link, review, correct or change one release's Apple Music release. Administrators only (the routes check
// on the server and the database checks again). "Search Apple Music" runs the same queries and scoring as automatic
// matching and shows every candidate with the reason it would or would not be linked automatically; the administrator
// decides. A pasted link is parsed here for feedback only; the server verifies its number with Apple before storing it.
// Spotify fields, artwork and the release itself are never changed.

/**
 * One release's Apple Music state as the server reports it: its row, and the counts when it sends them. The one read behind
 * opening this dialog from a release and behind refreshing a row after a change.
 */
export async function readReleaseAppleMusic(id: string): Promise<{ release: ReleaseDirectoryRow; counts?: ReleaseCounts }> {
  const fallback = 'Could not load Apple Music status for this release.'
  const data = await readResponse<{ release?: ReleaseDirectoryRow; counts?: ReleaseCounts } | null>(await fetch(`/api/releases/${id}/apple-music`, { cache: 'no-store' }), fallback)
  if (!data?.release) throw new Error(fallback)
  return { release: data.release, counts: data.counts }
}

type Search =
  | { status: 'idle' }
  | { status: 'loading' }
  | { status: 'ready'; candidates: ReleaseCandidateView[]; decision: string; partial: boolean }
  | { status: 'failed'; message: string; seconds: number }

export function ReleaseAppleMusicDialog({ open, onOpenChange, release, proposed, onDone }: {
  open: boolean
  onOpenChange: (open: boolean) => void
  release: ReleaseDirectoryRow
  /** A link to begin with: what a correction proposes. */
  proposed?: string | null
  /** Called with a sentence describing what changed. */
  onDone: (message: string) => void
}) {
  return <ReleaseAppleMusicForm key={`${open}-${release.id}`} open={open} onOpenChange={onOpenChange} release={release} proposed={proposed} onDone={onDone} />
}

function ReleaseAppleMusicForm({ open, onOpenChange, release, proposed, onDone }: Parameters<typeof ReleaseAppleMusicDialog>[0]) {
  const generated = useId()
  const linked = Boolean(release.apple_music_id)
  const [mode, setMode] = useState<'search' | 'url'>(proposed ? 'url' : 'search')
  const [search, setSearch] = useState<Search>({ status: 'idle' })
  const [selected, setSelected] = useState<ReleaseCandidateView | null>(null)
  const [url, setUrl] = useState(proposed ?? '')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const started = useRef(false)
  const pasted = useMemo(() => (url.trim() ? parseAppleMusicReleaseUrl(url) : null), [url])

  const waiting = search.status === 'failed' && search.seconds > 0
  useEffect(() => {
    if (!waiting) return
    const timer = setInterval(() => setSearch((current) => (current.status === 'failed' && current.seconds > 0
      ? { ...current, seconds: current.seconds - 1, message: appleFailureMessage('rate-limited', current.seconds - 1) } : current)), 1000)
    return () => clearInterval(timer)
  }, [waiting])

  const run = async () => {
    setSelected(null)
    setError('')
    setSearch({ status: 'loading' })
    try {
      const response = await fetch(`/api/releases/${release.id}/apple-music/search`, { cache: 'no-store' })
      const data = await response.json().catch(() => ({})) as { candidates?: ReleaseCandidateView[]; decision?: string; partial?: boolean; error?: string; retry_after?: number }
      if (!response.ok || !data.candidates) {
        const seconds = response.status === 429 ? data.retry_after ?? 0 : 0
        setSearch({ status: 'failed', seconds, message: response.status === 429 ? appleFailureMessage('rate-limited', seconds) : data.error || 'Apple Music could not be reached. Try again.' })
        return
      }
      setSearch({ status: 'ready', candidates: data.candidates, decision: data.decision ?? 'none', partial: data.partial === true })
      const best = data.candidates.find((candidate) => candidate.recommended)
      if (best && best.id !== release.apple_music_id) setSelected(best)
    } catch {
      setSearch({ status: 'failed', seconds: 0, message: 'Could not reach Show Tracker. Check your connection and try again.' })
    }
  }
  // Opening the dialog on an unlinked release is the request to search: do it straight away.
  useEffect(() => {
    if (started.current || linked) return
    started.current = true
    void run()
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once per opening
  }, [])

  const submit = async (body: Record<string, unknown>) => {
    setBusy(true)
    setError('')
    try {
      const response = await fetch(`/api/releases/${release.id}/apple-music`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ expected_apple_music_id: release.apple_music_id, ...body }),
      })
      const data = await response.json().catch(() => ({})) as { outcome?: string; apple_name?: string; error?: string; retry_after?: number }
      if (!response.ok) {
        setError(response.status === 429 ? appleFailureMessage('rate-limited', data.retry_after ?? 0) : data.error || 'Could not update the release.')
        return
      }
      onDone(data.outcome === 'unchanged'
        ? 'The release already had that Apple Music link. Nothing was changed.'
        : `Linked to “${data.apple_name ?? 'the Apple Music release'}” on Apple Music. Spotify and everything else are unchanged.`)
      onOpenChange(false)
    } catch {
      setError('Could not reach Show Tracker. Check your connection and try again.')
    } finally {
      setBusy(false)
    }
  }

  const alreadyThis = (mode === 'search' ? selected?.id : pasted?.ok ? pasted.id : null) === release.apple_music_id && linked
  const canLink = mode === 'search' ? Boolean(selected) && !alreadyThis : Boolean(pasted?.ok) && !alreadyThis
  const link = () => {
    if (mode === 'search' && selected) void submit({ apple_music_id: selected.id, kind: selected.kind })
    else if (mode === 'url' && pasted?.ok) void submit({ url })
  }

  const date = release.release_date ? format(parseISO(release.release_date), 'MMM d, yyyy') : null
  const status = search.status === 'loading' ? 'Searching Apple Music…'
    : search.status === 'failed' ? search.message
    : search.status === 'ready'
      ? search.candidates.length === 0
        ? 'Apple Music found nothing that looks like this release. It may not be on Apple Music yet; automatic matching keeps checking daily. You can also paste a link.'
        : `${search.candidates.length} result${search.candidates.length === 1 ? '' : 's'} from Apple Music. ${search.decision === 'match'
          ? 'The best match is selected; open it to check before linking.'
          : search.decision === 'ambiguous' ? 'Several look equally likely, so none would be linked automatically. Open them to check, then choose one, or none.'
          : 'None is close enough to link automatically. Choose one only if you have checked it.'}${search.partial ? ' Some searches failed, so the list may be incomplete.' : ''}`
      : ''

  return (
    <Dialog open={open} onOpenChange={(next) => { if (!busy) onOpenChange(next) }}>
      <DialogContent size="complex" busy={busy}>
        <DialogHeader>
          <DialogTitle>Apple Music for “{release.name}”</DialogTitle>
          <DialogDescription>
            {release.credits || release.artist_name} · {releaseTypeLabel(release.release_type)}{date ? ` · ${date}` : ''}
            {release.total_tracks ? ` · ${release.total_tracks} ${release.total_tracks === 1 ? 'track' : 'tracks'}` : ''}
          </DialogDescription>
        </DialogHeader>
        <DialogBody>
          <div className="apple-picker">
            <p className="apple-picker-note">
              {linked ? (
                <>
                  {release.link_method === 'manual' ? 'Linked by hand to ' : 'Linked automatically to '}
                  {isAppleMusicReleaseUrl(release.apple_music_url)
                    ? <a className="apple-link" href={release.apple_music_url} target="_blank" rel="noopener noreferrer"><AppleMusicIcon />this {release.apple_music_kind === 'song' ? 'song' : 'release'} on Apple Music</a>
                    : release.apple_music_id}
                  . Choose a different one below to correct it.
                </>
              ) : <>Status: {STATUS_LABEL[release.status]}. Choose the matching album, single or EP, or paste its link.</>}
            </p>
            <div className="apple-actions" role="group" aria-label="How to choose the release">
              <Button type="button" variant="outline" aria-pressed={mode === 'search'} onClick={() => { setMode('search'); setError('') }}>Search Apple Music</Button>
              <Button type="button" variant="outline" aria-pressed={mode === 'url'} onClick={() => { setMode('url'); setError('') }}>Paste a link</Button>
            </div>
            {mode === 'search' ? (
              <>
                <div className="apple-actions">
                  <Button type="button" variant="outline" loading={search.status === 'loading'} disabled={waiting} onClick={() => void run()}>
                    {search.status === 'idle' ? 'Search now' : 'Search again'}
                  </Button>
                </div>
                <p className="apple-picker-status" role="status">{status}</p>
                {search.status === 'ready' && search.candidates.length > 0 && (
                  <fieldset className="apple-candidates">
                    <legend className="sr-only">Apple Music results for {release.name}</legend>
                    {search.candidates.map((candidate) => {
                      const id = `${generated}-${candidate.kind}-${candidate.id}`
                      const isSelected = selected?.kind === candidate.kind && selected.id === candidate.id
                      const current = candidate.id === release.apple_music_id
                      const candidateDate = candidate.releaseDate ? format(parseISO(candidate.releaseDate), 'MMM d, yyyy') : 'No date'
                      return (
                        <div key={`${candidate.kind}:${candidate.id}`} className="apple-candidate release-candidate" data-selected={isSelected} data-focus-proxy="">
                          <label htmlFor={id}>
                            <input id={id} type="radio" name={`apple-${generated}`} checked={isSelected} onChange={() => { setSelected(candidate); setError('') }} />
                            <span className="apple-candidate-glyph" aria-hidden="true"><AppleMusicIcon /></span>
                            <span className="apple-candidate-text">
                              <span className="apple-candidate-name">{candidate.name}</span>
                              <span className="apple-candidate-meta">
                                <span>{candidate.artistName} · {candidate.type_label} · {candidateDate}{candidate.kind === 'album' && candidate.trackCount ? ` · ${candidate.trackCount} ${candidate.trackCount === 1 ? 'track' : 'tracks'}` : ''}</span>
                                {candidate.recommended && <Badge variant="success">Best match</Badge>}
                                {current && <Badge variant="info">Linked now</Badge>}
                                {candidate.explicitness === 'cleaned' && <Badge variant="outline">Clean</Badge>}
                              </span>
                              <span className="release-candidate-notes">
                                {candidate.rejected ? `Not linked automatically: ${candidate.rejected.toLowerCase()}. ` : ''}{candidate.notes.filter((note) => note !== candidate.rejected).join(' · ')}
                              </span>
                            </span>
                          </label>
                          <Button variant="link" size="sm" asChild className="apple-candidate-open">
                            <a href={candidate.url} target="_blank" rel="noopener noreferrer" aria-label={`Open ${candidate.name} on Apple Music (opens in a new tab)`}>
                              Open on Apple Music<ExternalLink aria-hidden="true" />
                            </a>
                          </Button>
                        </div>
                      )
                    })}
                  </fieldset>
                )}
                {alreadyThis && <p className="apple-picker-note">This release is already linked to that Apple Music release.</p>}
              </>
            ) : (
              <>
                <Field label="Apple Music release link" description="The link to an album, single or EP (https://music.apple.com/us/album/…), or to one song on it (…?i=…). Any country works. Show Tracker does not open the link: only its number is checked with Apple.">
                  <Input value={url} maxLength={500} inputMode="url" autoComplete="off" spellCheck={false} placeholder="https://music.apple.com/us/album/…"
                    aria-invalid={pasted ? !pasted.ok : undefined} onChange={(event) => { setUrl(event.target.value); setError('') }}
                    onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); event.stopPropagation(); if (canLink && !busy) link() } }} />
                </Field>
                {pasted && !pasted.ok && <p className="apple-picker-status" role="status">{pasted.error}</p>}
                {pasted?.ok && !alreadyThis && <p className="apple-picker-status" role="status">{pasted.kind === 'song' ? 'Song' : 'Release'} number {pasted.id} (country {pasted.storefront.toUpperCase()}). It is checked with Apple Music when you link.</p>}
                {alreadyThis && <p className="apple-picker-note">This release is already linked to that Apple Music release.</p>}
              </>
            )}
          </div>
        </DialogBody>
        <DialogFooter error={error}>
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)} disabled={busy}>Cancel</Button>
          <Button type="button" onClick={link} loading={busy} disabled={!canLink}>{linked ? 'Switch to this release' : 'Link this release'}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

/** Removing a link asks what automatic matching should do next: look again, or leave this release alone. */
export function UnlinkReleaseDialog({ release, busy, error, onCancel, onConfirm }: {
  release: ReleaseDirectoryRow | null
  busy: boolean
  error: string
  onCancel: () => void
  onConfirm: (searches: 'allow' | 'disable') => void
}) {
  const generated = useId()
  const [choice, setChoice] = useState<'allow' | 'disable'>('allow')
  const cancelRef = useRef<HTMLButtonElement>(null)
  return (
    <Dialog open={Boolean(release)} onOpenChange={(next) => { if (!next && !busy) onCancel() }}>
      <DialogContent size="confirm" busy={busy} onOpenAutoFocus={(event) => { event.preventDefault(); cancelRef.current?.focus() }}>
        <DialogHeader>
          <DialogTitle>Remove the Apple Music link for “{release?.name ?? 'this release'}”?</DialogTitle>
          <DialogDescription>Only the Apple Music link is removed. Spotify, artwork and everything else are kept.</DialogDescription>
        </DialogHeader>
        <DialogBody>
          <fieldset className="release-unlink-choices">
            <legend className="release-unlink-legend">After removing it</legend>
            <label className="release-unlink-choice" htmlFor={`${generated}-allow`}>
              <input id={`${generated}-allow`} type="radio" name={`unlink-${generated}`} checked={choice === 'allow'} onChange={() => setChoice('allow')} />
              <span><strong>Search again automatically</strong><span>Automatic matching may find and link a different release.</span></span>
            </label>
            <label className="release-unlink-choice" htmlFor={`${generated}-disable`}>
              <input id={`${generated}-disable`} type="radio" name={`unlink-${generated}`} checked={choice === 'disable'} onChange={() => setChoice('disable')} />
              <span><strong>Don&apos;t search again</strong><span>The release stays without an Apple Music link until you link it by hand.</span></span>
            </label>
          </fieldset>
        </DialogBody>
        <DialogFooter error={error}>
          <Button type="button" variant="outline" ref={cancelRef} onClick={onCancel} disabled={busy}>Cancel</Button>
          <Button type="button" variant="destructive" loading={busy} onClick={() => onConfirm(choice)}>{busy ? 'Removing…' : 'Remove link'}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
