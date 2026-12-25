'use client'

import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from 'react'
import Link from '@/components/PressLink'
import { ArrowLeft, CheckCircle2, ExternalLink, Music } from 'lucide-react'
import { AppleMusicIcon } from '@/components/AppleMusicIcon'
import { AppleCandidateList } from '@/components/AppleMusicArtistPicker'
import { ArtistAppleMusicDialog } from '@/components/ArtistAppleMusicDialog'
import { Alert } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { ChipGroup, FilterChip } from '@/components/ui/chip'
import { ConfirmDialog } from '@/components/ui/confirm-dialog'
import { CheckboxField } from '@/components/ui/form'
import { IdentityThumb } from '@/components/ui/identity-row'
import { ProgressBar } from '@/components/ui/progress'
import { EmptyState } from '@/components/ui/state-panel'
import { useToast } from '@/components/ui/toast'
import { appleFailureMessage, appleSearchClient, type AppleMusicCandidate } from '@/lib/apple-music'
import {
  AppleBulkRunner, chunk, duplicateProposals, estimateMinutes, summarizeApply,
  type ApplyOutcome, type ApplyStatus, type ApprovedMatch, type BulkRowState,
} from '@/lib/apple-music-bulk'
import { classifyMatch, type MatchResult } from '@/lib/apple-music-matching'
import type { DirectoryArtist } from '@/lib/artist-directory'
import { artistPath, isTrustedArtworkUrl } from '@/lib/entities'
import '@/components/apple-music-picker.css'
import './artist-management.css'

// MAINT-20 (20D): match the artists that have no Apple Music profile yet. The administrator starts the search, watches it
// run (one artist at a time, a few seconds apart, within Apple's limit), reviews what it found and applies only what they
// approved. A strong suggestion (exactly one Apple Music artist with the same name, for an artist whose name is not shared
// with another Show Tracker artist) is preselected for review; everything else needs a deliberate choice; nothing is saved
// until Apply selected, and the database re-checks every item then (an artist linked or changed meanwhile is never
// overwritten, and an identifier already used is refused). Nothing here merges, renames or otherwise changes an artist.

const PAGE_SIZE = 50
type Filter = 'strong' | 'multiple' | 'none' | 'failed' | 'selected'
const FILTER_LABELS: Record<Filter, string> = {
  strong: 'Strong suggestion', multiple: 'Needs a choice', none: 'No suitable match', failed: 'Search failed', selected: 'Selected',
}
const OUTCOME_NOTE: Partial<Record<ApplyStatus, string>> = {
  stale: 'Not changed: this artist was linked or changed since the review. Nothing was overwritten.',
  conflict: 'Refused: that Apple Music profile is already used by another artist.',
  invalid: 'Could not be saved.',
  not_found: 'This artist no longer exists.',
  unconfirmed: 'Could not be confirmed. Reload the artists to see whether it was linked.',
}

export function AppleMusicMatcher({ artists, duplicates, onBack, onLinked }: {
  /** Every artist (the directory), so the matcher can skip the linked ones and tell which identifiers are taken. */
  artists: readonly DirectoryArtist[]
  /** Artists that share a loose name with another artist (B-91): a name match is not enough for them. */
  duplicates: ReadonlySet<string>
  onBack: () => void
  onLinked: (artistId: string, apple: { apple_music_artist_id: string; apple_music_url: string }) => void
}) {
  const { showToast } = useToast()
  const client = useMemo(() => appleSearchClient(), [])

  const unlinked = useMemo(() => artists.filter((artist) => !artist.apple_music_artist_id && !artist.apple_music_absent)
    .sort((a, b) => (b.show_count ?? -1) - (a.show_count ?? -1) || a.artist_name.localeCompare(b.artist_name, undefined, { sensitivity: 'base' }) || a.id.localeCompare(b.id)), [artists])
  const linkedCount = artists.filter((artist) => artist.apple_music_artist_id).length
  const holders = useMemo(() => {
    const map = new Map<string, { id: string; artist_name: string }>()
    for (const artist of artists) if (artist.apple_music_artist_id) map.set(artist.apple_music_artist_id, { id: artist.id, artist_name: artist.artist_name })
    return map
  }, [artists])
  const [runner] = useState(() => new AppleBulkRunner({
    search: (name, signal) => client.search(name, 'bulk', { signal }),
    peek: (name) => client.peek(name),
  }))
  useEffect(() => { runner.setLinked(new Set(artists.filter((artist) => artist.apple_music_artist_id).map((artist) => artist.id))) }, [runner, artists])
  useEffect(() => { runner.setItems(unlinked.map((artist) => ({ id: artist.id, name: artist.artist_name }))) }, [runner, unlinked])
  useEffect(() => () => runner.cancel(), [runner])
  const snapshot = useSyncExternalStore(runner.subscribe, runner.getSnapshot, runner.getSnapshot)

  const [, tick] = useState(0)
  useEffect(() => {
    if (snapshot.pausedUntil === null) return
    const timer = setInterval(() => tick((n) => n + 1), 1000)
    return () => clearInterval(timer)
  }, [snapshot.pausedUntil])
  const pauseSeconds = runner.secondsUntilResume()

  // What the matcher found, per artist, classified conservatively (never persisted).
  const matches = useMemo(() => {
    const out = new Map<string, MatchResult>()
    for (const artist of unlinked) {
      const state = snapshot.rows.get(artist.id)
      if (state?.status !== 'done') continue
      out.set(artist.id, classifyMatch(artist, state.candidates, { artistId: artist.id, sameNameElsewhere: duplicates.has(artist.id), holderOf: (id) => holders.get(id) ?? null }))
    }
    return out
  }, [unlinked, snapshot.rows, duplicates, holders])

  // The administrator's choices. Only overrides are stored; otherwise a strong suggestion is preselected.
  const [overrides, setOverrides] = useState<Record<string, string | null>>({})
  const choiceOf = useCallback((id: string): string | null => (id in overrides ? overrides[id] : (matches.get(id)?.preselected ?? null)), [overrides, matches])
  const approved = useMemo(() => {
    const list: ApprovedMatch[] = []
    for (const artist of unlinked) {
      const chosen = choiceOf(artist.id)
      const candidate = chosen ? matches.get(artist.id)?.candidates.find((c) => c.id === chosen) : undefined
      if (candidate) list.push({ artistId: artist.id, artistName: artist.artist_name, appleId: candidate.id, profileUrl: candidate.profile_url })
    }
    return list
  }, [unlinked, matches, choiceOf])
  const clashes = useMemo(() => duplicateProposals(approved), [approved])
  const clashing = useMemo(() => new Set([...clashes.values()].flat().map((match) => match.artistId)), [clashes])

  const [outcomes, setOutcomes] = useState<Record<string, ApplyOutcome>>({})
  const [summary, setSummary] = useState<{ tone: 'success' | 'warning' | 'danger'; text: string } | null>(null)
  const [confirming, setConfirming] = useState(false)
  const [applying, setApplying] = useState(false)
  const [filter, setFilter] = useState<Filter | null>(null)
  const [visible, setVisible] = useState(PAGE_SIZE)
  const [manual, setManual] = useState<DirectoryArtist | null>(null)

  const counts = useMemo(() => {
    const c: Record<Filter, number> = { strong: 0, multiple: 0, none: 0, failed: snapshot.failed, selected: approved.length }
    for (const match of matches.values()) c[match.kind]++
    return c
  }, [matches, snapshot.failed, approved.length])

  const rows = useMemo(() => unlinked.filter((artist) => {
    if (!filter) return true
    const state = snapshot.rows.get(artist.id)
    if (filter === 'failed') return state?.status === 'failed'
    if (filter === 'selected') return approved.some((match) => match.artistId === artist.id)
    return matches.get(artist.id)?.kind === filter
  }), [unlinked, filter, snapshot.rows, matches, approved])
  const page = rows.slice(0, visible)

  const cachedCount = unlinked.filter((artist) => snapshot.rows.get(artist.id)?.status === 'pending' && client.peek(artist.artist_name)).length
  const minutes = estimateMinutes(snapshot.remaining - cachedCount)
  const start = () => { void runner.start() }
  const retry = () => { runner.retryFailed(); void runner.start() }
  const progress = snapshot.total ? `${snapshot.searched} of ${snapshot.total} searched · ${snapshot.remaining} remaining${snapshot.failed ? ` · ${snapshot.failed} failed` : ''}` : ''

  const apply = async () => {
    setApplying(true)
    setSummary(null)
    const done: ApplyOutcome[] = []
    for (const group of chunk(approved)) {
      try {
        const response = await fetch('/api/artists/apple-music/apply', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ items: group.map((m) => ({ artist_id: m.artistId, apple_music_id: m.appleId, apple_music_url: m.profileUrl })) }),
        })
        const data = await response.json().catch(() => ({})) as { results?: Array<{ status: ApplyStatus; holder?: { id: string; artist_name: string } }>; error?: string }
        if (!response.ok || !Array.isArray(data.results) || data.results.length !== group.length) {
          // The answer is unknown: never reported as success.
          for (const m of group) done.push({ artistId: m.artistId, status: 'unconfirmed' })
          continue
        }
        group.forEach((m, index) => done.push({ artistId: m.artistId, status: data.results![index].status, holder: data.results![index].holder }))
      } catch {
        for (const m of group) done.push({ artistId: m.artistId, status: 'unconfirmed' })
      }
    }
    const byId = new Map(approved.map((m) => [m.artistId, m]))
    for (const outcome of done) {
      if (outcome.status !== 'linked' && outcome.status !== 'unchanged') continue
      const m = byId.get(outcome.artistId)
      if (m) onLinked(m.artistId, { apple_music_artist_id: m.appleId, apple_music_url: m.profileUrl })
    }
    setOutcomes(Object.fromEntries(done.filter((o) => o.status !== 'linked' && o.status !== 'unchanged').map((o) => [o.artistId, o])))
    const result = summarizeApply(done)
    setSummary(result)
    if (result.tone === 'success') showToast({ title: 'Apple Music linked', description: result.text, type: 'success', duration: 5000 })
    setApplying(false)
    setConfirming(false)
  }

  const choose = (id: string, appleId: string | null) => setOverrides((current) => ({ ...current, [id]: appleId }))
  const selectAllStrong = () => setOverrides((current) => {
    const next = { ...current }
    for (const [id, match] of matches) if (match.kind === 'strong') next[id] = match.preselected
    return next
  })
  const clearSelection = () => setOverrides(() => Object.fromEntries(unlinked.map((artist) => [artist.id, null])))

  return (
    <div className="apple-match">
      <div className="apple-match-head">
        <Button variant="ghost" onClick={onBack} disabled={applying}><ArrowLeft aria-hidden="true" />Back to artists</Button>
        <h2 className="apple-match-title"><AppleMusicIcon />Match Apple Music profiles</h2>
        <p className="apple-match-lede">
          Searches Apple Music for each artist that has no Apple Music profile, one at a time. Review the results and apply only the ones you approve.
          Nothing is saved until you apply, and an artist’s name, Spotify profile, artwork and release tracking are never changed.
        </p>
      </div>

      {unlinked.length === 0 ? (
        <EmptyState icon={CheckCircle2} title="Every artist has an Apple Music profile" description="There is nothing to match." />
      ) : (
        <>
          <section className="apple-match-panel" aria-label="Search progress">
            <ProgressBar value={snapshot.searched} max={Math.max(1, snapshot.total)} label="Artists searched" size="md" />
            <p className="apple-match-progress" role="status">
              {progress}
              {snapshot.running && pauseSeconds > 0 && ` · Apple Music is busy, continuing in ${pauseSeconds} second${pauseSeconds === 1 ? '' : 's'}`}
              {snapshot.running && pauseSeconds === 0 && ' · searching…'}
            </p>
            <p className="apple-match-fine">
              {linkedCount > 0 && <>{linkedCount} {linkedCount === 1 ? 'artist already has' : 'artists already have'} an Apple Music profile and {linkedCount === 1 ? 'is' : 'are'} skipped; existing links are never replaced here. </>}
              Searches run about every five seconds to stay within Apple’s limit{minutes > 0 ? `, so the ${snapshot.remaining - cachedCount} not yet searched take about ${minutes} minute${minutes === 1 ? '' : 's'}` : ''}. Artists with the most shows go first. You can cancel and continue later; finished searches are kept in this browser for a day.
            </p>
            {snapshot.unavailable && <Alert tone="warning">Apple Music search is not available right now. Searching stopped; try again later.</Alert>}
            <div className="apple-actions">
              {!snapshot.running && snapshot.remaining > 0 && (
                <Button onClick={start} disabled={applying}>{snapshot.searched > 0 ? 'Continue matching' : 'Start matching'}</Button>
              )}
              {snapshot.running && <Button variant="outline" onClick={() => runner.cancel()}>Cancel</Button>}
              {snapshot.failed > 0 && !snapshot.running && <Button variant="outline" onClick={retry}>Retry {snapshot.failed} failed</Button>}
            </div>
          </section>

          {summary && <Alert tone={summary.tone}>{summary.text}</Alert>}
          {clashes.size > 0 && (
            <Alert tone="warning">
              {clashes.size === 1 ? 'One Apple Music profile is' : `${clashes.size} Apple Music profiles are`} selected for more than one artist. Keep one artist for each and deselect the others before applying.
            </Alert>
          )}

          <ChipGroup label="Filter results">
            {(Object.keys(FILTER_LABELS) as Filter[]).map((key) => (
              <FilterChip key={key} selected={filter === key} onClick={() => { setFilter(filter === key ? null : key); setVisible(PAGE_SIZE) }}>
                {FILTER_LABELS[key]} ({counts[key]})
              </FilterChip>
            ))}
          </ChipGroup>
          <div className="apple-actions">
            <Button variant="ghost" size="sm" onClick={selectAllStrong} disabled={counts.strong === 0}>Select all strong suggestions</Button>
            <Button variant="ghost" size="sm" onClick={clearSelection} disabled={approved.length === 0}>Clear selection</Button>
          </div>

          {rows.length === 0 ? (
            <EmptyState plain icon={Music} title="Nothing matches this filter" description={snapshot.searched === 0 ? 'Start matching to see results.' : 'Try another filter.'}
              actionLabel={filter ? 'Show all' : undefined} onAction={filter ? () => setFilter(null) : undefined} />
          ) : (
            <>
              <ul className="apple-match-list">
                {page.map((artist) => (
                  <MatchRow key={artist.id} artist={artist} state={snapshot.rows.get(artist.id) ?? { status: 'pending' }} match={matches.get(artist.id) ?? null}
                    choice={choiceOf(artist.id)} clashing={clashing.has(artist.id)} outcome={outcomes[artist.id] ?? null} disabled={applying}
                    onChoose={(appleId) => choose(artist.id, appleId)}
                    onRetry={() => { runner.research(artist.id); void runner.start() }}
                    onManual={() => setManual(artist)} />
                ))}
              </ul>
              {rows.length > page.length && (
                <Button variant="outline" className="justify-self-center" onClick={() => setVisible(visible + PAGE_SIZE)}>
                  Show more ({rows.length - page.length} remaining)
                </Button>
              )}
            </>
          )}

          <div className="apple-match-bar" role="region" aria-label="Apply selection">
            <p role="status">{approved.length} {approved.length === 1 ? 'artist' : 'artists'} selected</p>
            <Button onClick={() => setConfirming(true)} disabled={approved.length === 0 || clashes.size > 0 || applying || snapshot.running}>
              Apply selected
            </Button>
          </div>
        </>
      )}

      <ConfirmDialog open={confirming} onOpenChange={setConfirming} tone="default"
        title={`Link ${approved.length} ${approved.length === 1 ? 'artist' : 'artists'} to Apple Music?`}
        description="Only the Apple Music profile link is added. Artists that were linked or changed since this review are left as they are, and nothing is overwritten."
        confirmLabel="Apply selected" loadingLabel="Applying…" loading={applying} onConfirm={() => void apply()} />
      {manual && (
        <ArtistAppleMusicDialog open onOpenChange={(open) => { if (!open) setManual(null) }} artist={manual}
          onDone={(updated, message) => {
            if (updated.apple_music_artist_id && updated.apple_music_url) onLinked(updated.id, { apple_music_artist_id: updated.apple_music_artist_id, apple_music_url: updated.apple_music_url })
            showToast({ title: 'Artist updated', description: message, type: 'success', duration: 5000 })
          }} />
      )}
    </div>
  )
}

function MatchRow({ artist, state, match, choice, clashing, outcome, disabled, onChoose, onRetry, onManual }: {
  artist: DirectoryArtist
  state: BulkRowState
  match: MatchResult | null
  choice: string | null
  clashing: boolean
  outcome: ApplyOutcome | null
  disabled: boolean
  onChoose: (appleId: string | null) => void
  onRetry: () => void
  onManual: () => void
}) {
  const art = artist.image_url && isTrustedArtworkUrl(artist.image_url) ? artist.image_url : null
  const kind = state.status === 'done' ? match?.kind ?? 'none' : state.status
  const badge: { label: string; variant: 'success' | 'warning' | 'danger' | 'outline' | 'info' } =
    kind === 'strong' ? { label: 'Strong suggestion', variant: 'success' }
      : kind === 'multiple' ? { label: 'Needs a choice', variant: 'warning' }
        : kind === 'none' ? { label: 'No suitable match', variant: 'outline' }
          : kind === 'failed' ? { label: 'Search failed', variant: 'danger' }
            : kind === 'searching' ? { label: 'Searching…', variant: 'info' }
              : { label: 'Not searched yet', variant: 'outline' }
  const only = match?.candidates[0]
  return (
    <li className="apple-match-row" data-kind={kind}>
      <div className="apple-match-who">
        <IdentityThumb src={art} kind="artist" size={40} />
        <div className="apple-match-name">
          <Link href={artistPath({ id: artist.id, slug: artist.slug })} target="_blank" rel="noopener noreferrer" className="hover:underline">{artist.artist_name}</Link>
          <span className="apple-match-sub">
            {artist.disambiguation && <>{artist.disambiguation} · </>}
            {artist.show_count === null ? 'show count not available' : `${artist.show_count} ${artist.show_count === 1 ? 'show' : 'shows'}`}
          </span>
        </div>
        <Badge variant={badge.variant}>{badge.label}</Badge>
      </div>
      <div className="apple-match-body">
        {outcome && <Alert tone={outcome.status === 'stale' ? 'warning' : 'danger'}>
          {OUTCOME_NOTE[outcome.status]}{outcome.holder && <> It is used by <Link className="apple-link" href={artistPath(outcome.holder)}>{outcome.holder.artist_name}</Link>.</>}
        </Alert>}
        {state.status === 'failed' && (
          <div className="apple-actions">
            <p className="apple-picker-status">{appleFailureMessage(state.reason)}</p>
            <Button variant="outline" size="sm" onClick={onRetry} disabled={disabled}>Retry</Button>
          </div>
        )}
        {state.status === 'done' && match?.kind === 'strong' && only && (
          <div className="apple-match-strong">
            <CheckboxField label={`Link to “${only.name}”`} description={only.genre ? `Apple Music genre: ${only.genre}` : 'Apple Music lists no genre'}
              checked={choice === only.id} disabled={disabled} onChange={(event) => onChoose(event.target.checked ? only.id : null)} />
            <Button variant="link" size="sm" asChild>
              <a href={only.profile_url} target="_blank" rel="noopener noreferrer" aria-label={`Open ${only.name} on Apple Music (opens in a new tab)`}>Open on Apple Music<ExternalLink aria-hidden="true" /></a>
            </Button>
          </div>
        )}
        {state.status === 'done' && match?.kind === 'multiple' && (
          <>
            {match.note && <p className="apple-picker-note">{match.note}</p>}
            <AppleCandidateList name={artist.artist_name} candidates={match.candidates} value={choice} groupName={`apple-match-${artist.id}`}
              legend={`Apple Music results for ${artist.artist_name}`} ownerId={artist.id} onChange={(candidate: AppleMusicCandidate) => onChoose(candidate.id)} />
            {choice && <div className="apple-actions"><Button variant="ghost" size="sm" onClick={() => onChoose(null)} disabled={disabled}>Clear choice</Button></div>}
          </>
        )}
        {state.status === 'done' && match?.kind === 'none' && (
          <div className="apple-actions">
            <p className="apple-picker-status">{match.note}</p>
            <Button variant="outline" size="sm" onClick={onManual} disabled={disabled}>Search or paste a link</Button>
          </div>
        )}
        {clashing && <p className="apple-match-warn" role="alert">Another selected artist uses the same Apple Music profile. Deselect one.</p>}
      </div>
    </li>
  )
}
