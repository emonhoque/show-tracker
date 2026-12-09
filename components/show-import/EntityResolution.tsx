'use client'

import { useId, useState } from 'react'
import { Search } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { FilterChip, ChipGroup } from '@/components/ui/chip'
import { Input } from '@/components/ui/input'
import { NativeSelect } from '@/components/ui/select'
import type { ImportManifest } from '@/lib/show-import/contract'
import {
  canonicalEntity, entityKey, packageTwins,
  type Candidate, type EntityKind, type EntityState, type ExistingArtist, type ExistingGroup, type ExistingVenue, type Resolution, type ResolveResult,
} from '@/lib/show-import/review'

type AnyCandidate = Candidate<ExistingVenue> | Candidate<ExistingArtist> | Candidate<ExistingGroup>

const REASON_LABEL = { spotify: 'same Spotify ID', exact: 'same name', similar: 'similar name', picked: 'chosen by search' } as const

function encode(resolution: Resolution | null): string {
  if (!resolution) return ''
  if (resolution.mode === 'existing') return `existing:${resolution.id}`
  if (resolution.mode === 'same') return `same:${resolution.ref}`
  if (resolution.mode === 'new') return resolution.spotify ? 'new-spotify' : 'new'
  return 'unlinked'
}

function decode(value: string): Resolution | null {
  if (value.startsWith('existing:')) return { mode: 'existing', id: value.slice(9) }
  if (value.startsWith('same:')) return { mode: 'same', ref: value.slice(5) }
  if (value === 'new-spotify') return { mode: 'new', spotify: true }
  if (value === 'new') return { mode: 'new', spotify: false }
  if (value === 'unlinked') return { mode: 'unlinked' }
  return null
}

function describeCandidate(kind: EntityKind, candidate: AnyCandidate): string {
  if (kind === 'venue') { const v = candidate as Candidate<ExistingVenue>; return `${v.name}, ${v.city}` }
  if (kind === 'artist') {
    const a = candidate as Candidate<ExistingArtist>
    return [a.artist_name, a.disambiguation && `(${a.disambiguation})`, a.spotify_id ? '· on Spotify' : '· no Spotify ID'].filter(Boolean).join(' ')
  }
  const g = candidate as Candidate<ExistingGroup>
  return g.type ? `${g.name} (${g.type})` : g.name
}

interface Row { kind: EntityKind; ref: string; name: string; detail: string; uses: number }

export function EntityResolution({ manifest, resolved, entities, onResolve, onPick, onAcceptSuggestions }: {
  manifest: ImportManifest
  resolved: ResolveResult
  entities: ReadonlyMap<string, EntityState>
  onResolve: (kind: EntityKind, ref: string, resolution: Resolution | null) => void
  onPick: (kind: EntityKind, ref: string, record: AnyCandidate) => void
  onAcceptSuggestions: () => void
}) {
  const [showAll, setShowAll] = useState(false)
  const uses = (kind: EntityKind, ref: string) => manifest.shows.filter((show) =>
    kind === 'venue' ? show.venue === ref : kind === 'group' ? show.group === ref : show.lineup.some((entry) => entry.artist === ref)).length

  const rows: Row[] = [
    ...manifest.venues.map((v) => ({ kind: 'venue' as const, ref: v.ref, name: v.name, detail: [v.city, v.address].filter(Boolean).join(' · '), uses: uses('venue', v.ref) })),
    ...(manifest.groups ?? []).map((g) => ({ kind: 'group' as const, ref: g.ref, name: g.name, detail: g.type, uses: uses('group', g.ref) })),
    ...manifest.artists.map((a) => ({ kind: 'artist' as const, ref: a.ref, name: a.name,
      detail: [a.disambiguation, a.spotify_id && `Spotify ${a.spotify_id}`].filter(Boolean).join(' · '), uses: uses('artist', a.ref) })),
  ]
  const pending = rows.filter((row) => !canonicalEntity(entities, row.kind, row.ref))
  const suggestions = pending.filter((row) => entities.get(entityKey(row.kind, row.ref))?.suggestion).length
  const visible = showAll ? rows : pending

  return (
    <section className="import-entities" aria-labelledby="import-entities-heading">
      <div className="import-section-head">
        <h2 id="import-entities-heading" className="import-section-title">Venues, artists and groups</h2>
        <p className="import-muted">
          {pending.length ? `${pending.length} ${pending.length === 1 ? 'needs a decision' : 'need a decision'}. ` : 'Everything is matched or will be created. '}
          Only an exact Spotify ID links an artist automatically; a matching name is a suggestion to confirm.
        </p>
      </div>
      <div className="import-actions">
        <ChipGroup label="Which entries to show">
          <FilterChip selected={!showAll} count={pending.length} onClick={() => setShowAll(false)}>Needs a decision</FilterChip>
          <FilterChip selected={showAll} count={rows.length} onClick={() => setShowAll(true)}>All</FilterChip>
        </ChipGroup>
        {suggestions > 0 && (
          <Button variant="secondary" size="sm" onClick={onAcceptSuggestions}>Accept {suggestions} suggestion{suggestions === 1 ? '' : 's'}</Button>
        )}
      </div>
      {visible.length === 0 ? (
        <p className="import-muted">Nothing needs a decision.</p>
      ) : (
        <ul className="import-entity-list">
          {visible.map((row) => (
            <EntityRow key={entityKey(row.kind, row.ref)} row={row} manifest={manifest} resolved={resolved} entities={entities} onResolve={onResolve} onPick={onPick} />
          ))}
        </ul>
      )}
    </section>
  )
}

function EntityRow({ row, manifest, resolved, entities, onResolve, onPick }: {
  row: Row
  manifest: ImportManifest
  resolved: ResolveResult
  entities: ReadonlyMap<string, EntityState>
  onResolve: (kind: EntityKind, ref: string, resolution: Resolution | null) => void
  onPick: (kind: EntityKind, ref: string, record: AnyCandidate) => void
}) {
  const id = useId()
  const state = entities.get(entityKey(row.kind, row.ref))
  const candidates: AnyCandidate[] = row.kind === 'venue' ? resolved.venues[row.ref] ?? []
    : row.kind === 'group' ? resolved.groups[row.ref] ?? [] : resolved.artists[row.ref]?.candidates ?? []
  const spotify = row.kind === 'artist' ? resolved.artists[row.ref]?.spotify ?? null : null
  const hasSpotify = row.kind === 'artist' && Boolean(manifest.artists.find((a) => a.ref === row.ref)?.spotify_id)
  const twins = packageTwins(manifest, row.kind, row.ref)
  const decided = Boolean(canonicalEntity(entities, row.kind, row.ref))
  const noun = row.kind === 'venue' ? 'venue' : row.kind === 'artist' ? 'artist' : 'group'
  const twinName = (ref: string) => row.kind === 'venue' ? manifest.venues.find((v) => v.ref === ref)?.name
    : row.kind === 'artist' ? manifest.artists.find((a) => a.ref === ref)?.name : manifest.groups?.find((g) => g.ref === ref)?.name

  return (
    <li className="import-entity" data-decided={decided || undefined}>
      <div className="import-entity-head">
        <span className="import-entity-name">{row.name}</span>
        <Badge variant="outline">{noun}</Badge>
        {decided ? <Badge variant="success">Decided</Badge> : <Badge variant="warning">Needs a decision</Badge>}
      </div>
      <p className="import-muted">
        {row.detail ? `${row.detail} · ` : ''}{row.uses} show{row.uses === 1 ? '' : 's'}
        {spotify?.state === 'verified' ? ` · Spotify: ${spotify.name}` : spotify?.state === 'missing' ? ' · not found on Spotify' : ''}
      </p>
      {state?.note && <p className="import-note">{state.note}</p>}
      <label className="sr-only" htmlFor={`${id}-choice`}>Decision for {noun} {row.name}</label>
      <NativeSelect id={`${id}-choice`} value={encode(state?.resolution ?? null)} onChange={(event) => onResolve(row.kind, row.ref, decode(event.target.value))}>
        <option value="">Choose…</option>
        {candidates.length > 0 && (
          <optgroup label="Use an existing record">
            {candidates.map((candidate) => (
              <option key={candidate.id} value={`existing:${candidate.id}`}>{describeCandidate(row.kind, candidate)} — {REASON_LABEL[candidate.reason]}</option>
            ))}
          </optgroup>
        )}
        <optgroup label={`Create a new ${noun}`}>
          {hasSpotify && <option value="new-spotify">New {noun} with the package&apos;s Spotify ID</option>}
          <option value="new">{hasSpotify ? `New ${noun} without a Spotify ID` : `New ${noun}`}</option>
        </optgroup>
        {twins.length > 0 && (
          <optgroup label="Same as another package entry">
            {twins.map((ref) => <option key={ref} value={`same:${ref}`}>Same as “{twinName(ref)}” ({ref})</option>)}
          </optgroup>
        )}
        {row.kind === 'artist' && <option value="unlinked">Billed name only (no artist record)</option>}
      </NativeSelect>
      {state?.suggestion && !state.resolution && (
        <p className="import-muted">Suggested: {state.suggestion.mode === 'existing' ? 'use the existing record' : state.suggestion.mode === 'same' ? `same as ${state.suggestion.ref}` : `create a new ${noun}`}.</p>
      )}
      <ExistingSearch kind={row.kind} name={row.name} onPick={(record) => onPick(row.kind, row.ref, record)} />
    </li>
  )
}

/** Finds another existing record by name, for a match the suggestions missed. Read only. */
function ExistingSearch({ kind, name, onPick }: { kind: EntityKind; name: string; onPick: (record: AnyCandidate) => void }) {
  const id = useId()
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [results, setResults] = useState<AnyCandidate[] | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  const search = async () => {
    const q = query.trim()
    if (!q) return
    setBusy(true)
    setError('')
    try {
      if (kind === 'group') {
        const response = await fetch('/api/series', { cache: 'no-store' })
        if (!response.ok) throw new Error()
        const { series } = await response.json() as { series: ExistingGroup[] }
        const needle = q.toLowerCase()
        setResults(series.filter((g) => g.name.toLowerCase().includes(needle)).slice(0, 20).map((g) => ({ id: g.id, name: g.name, type: g.type, slug: g.slug ?? null, reason: 'picked' as const })))
      } else {
        const response = await fetch(kind === 'venue' ? `/api/venues?q=${encodeURIComponent(q)}` : `/api/artists/identities?q=${encodeURIComponent(q)}`, { cache: 'no-store' })
        if (!response.ok) throw new Error()
        const body = await response.json() as { venues?: ExistingVenue[]; artists?: ExistingArtist[] }
        setResults(kind === 'venue'
          ? (body.venues ?? []).map((v) => ({ id: v.id, name: v.name, city: v.city, address: v.address ?? null, slug: v.slug ?? null, reason: 'picked' as const }))
          : (body.artists ?? []).map((a) => ({ id: a.id, artist_name: a.artist_name, disambiguation: a.disambiguation ?? null, spotify_id: a.spotify_id ?? null, slug: a.slug ?? null, image_url: a.image_url ?? null, reason: 'picked' as const })))
      }
    } catch {
      setError('Search failed. Try again.')
    } finally {
      setBusy(false)
    }
  }

  if (!open) {
    return (
      <Button variant="link" size="sm" className="import-search-toggle" onClick={() => { setOpen(true); setQuery(name) }}>
        <Search aria-hidden="true" />Search Show Tracker
      </Button>
    )
  }
  return (
    <div className="import-search">
      <form className="import-search-form" onSubmit={(event) => { event.preventDefault(); void search() }}>
        <label className="sr-only" htmlFor={`${id}-q`}>Search existing {kind === 'group' ? 'groups' : `${kind}s`}</label>
        <Input id={`${id}-q`} value={query} onChange={(event) => setQuery(event.target.value)} />
        <Button type="submit" variant="outline" size="sm" loading={busy}>Search</Button>
        <Button type="button" variant="ghost" size="sm" onClick={() => { setOpen(false); setResults(null) }}>Close</Button>
      </form>
      {error && <p className="import-error" role="alert">{error}</p>}
      {results && (
        results.length === 0 ? <p className="import-muted" role="status">No matches.</p> : (
          <ul className="import-search-results">
            {results.map((record) => (
              <li key={record.id}>
                <span>{describeCandidate(kind, record)}</span>
                <Button variant="outline" size="sm" onClick={() => { onPick(record); setOpen(false); setResults(null) }}>Use this</Button>
              </li>
            ))}
          </ul>
        )
      )}
    </div>
  )
}
