'use client'

import { useEffect, useId, useRef, useState } from 'react'
import Image from 'next/image'
import { ArrowDown, ArrowUp, Link2, Link2Off, Music, Plus, Search, Trash2, UserPlus } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button, IconButton } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Field } from '@/components/ui/form'
import { SearchField } from '@/components/ui/search-field'
import { SegmentedControl } from '@/components/ui/segmented-control'
import { useToast } from '@/components/ui/toast'
import type { ShowArtist } from '@/lib/types'
import { LINEUP_MAX, artistIdentityLabel, isTrustedArtworkUrl, needsSameActAnswer, type ArtistIdentity } from '@/lib/entities'
import { matchesSearch } from '@/lib/search'

// The lineup editor of Add and Edit Show (Phase 6, DEC-137). Every artist a member adds is an artist identity: an
// existing one, one created from a Spotify result, or a new one without Spotify (local and support acts). Billing and
// order are the member's; the billed name stays as entered even when the identity is renamed later. Entries saved
// before identities existed stay unresolved until a member links them; nothing is matched by name automatically.

interface ShowArtistsManagerProps {
  showArtists: ShowArtist[]
  onArtistsChange: (artists: ShowArtist[]) => void
  /** The lineup as stored, when editing: a renamed or relinked saved entry asks whether it is the same act. */
  savedArtists?: ShowArtist[]
}

/** Above this many entries the editor offers a filter. */
const FILTER_FROM = 20

type IdentityResult = ArtistIdentity & { lineup_count?: number }

interface SpotifySearchResult {
  id: string
  name: string
  external_urls: { spotify: string }
  images: Array<{ url: string; height: number; width: number }>
}

const POSITIONS = [
  { value: 'Headliner', label: 'Headliner' },
  { value: 'Support', label: 'Support' },
  { value: 'Local', label: 'Local' },
] as const

function entryFromIdentity(identity: ArtistIdentity, billedName: string, position: ShowArtist['position']): ShowArtist {
  return {
    artist: billedName,
    position,
    artist_id: identity.id,
    spotify_id: identity.spotify_id ?? '',
    spotify_url: identity.spotify_url ?? '',
    ...(identity.image_url ? { image_url: identity.image_url } : {}),
  }
}

export function ShowArtistsManager({ showArtists, onArtistsChange, savedArtists }: ShowArtistsManagerProps) {
  const { showToast } = useToast()
  const panelId = useId()
  const [open, setOpen] = useState(false)
  /** Index of an existing entry being linked to an identity, or null when adding a new artist. */
  const [linkingIndex, setLinkingIndex] = useState<number | null>(null)
  const [query, setQuery] = useState('')
  /** The latest identity search, keyed by the query it answers so a stale answer is never shown. */
  const [identitySearch, setIdentitySearch] = useState<{ q: string; state: 'loading' | 'idle' | 'error'; items: IdentityResult[] }>({ q: '', state: 'idle', items: [] })
  const [spotifyResults, setSpotifyResults] = useState<SpotifySearchResult[] | null>(null)
  const [spotifySearching, setSpotifySearching] = useState(false)
  const [busy, setBusy] = useState(false)
  const [creating, setCreating] = useState(false)
  const [newName, setNewName] = useState('')
  const [newNote, setNewNote] = useState('')
  const [createError, setCreateError] = useState('')
  const searchRef = useRef<HTMLInputElement | null>(null)
  const [filter, setFilter] = useState('')

  // Community identities, searched as the member types (this application's own data, no Spotify quota).
  useEffect(() => {
    const text = query.trim()
    if (!open || !text) return
    const controller = new AbortController()
    const timer = setTimeout(async () => {
      try {
        const response = await fetch(`/api/artists/identities?q=${encodeURIComponent(text.slice(0, 100))}`, { signal: controller.signal })
        if (!response.ok) throw new Error('search failed')
        const data = await response.json()
        setIdentitySearch({ q: text, state: 'idle', items: Array.isArray(data.artists) ? data.artists : [] })
      } catch (error) {
        if ((error as Error).name !== 'AbortError') setIdentitySearch({ q: text, state: 'error', items: [] })
      }
    }, 250)
    return () => {
      controller.abort()
      clearTimeout(timer)
    }
  }, [query, open])

  const close = () => {
    setOpen(false)
    setLinkingIndex(null)
    setQuery('')
    setSpotifyResults(null)
    setCreating(false)
    setCreateError('')
  }

  const startAdding = () => {
    if (open && linkingIndex === null) return close()
    setLinkingIndex(null)
    setOpen(true)
    setTimeout(() => searchRef.current?.focus(), 0)
  }

  const startLinking = (index: number) => {
    setLinkingIndex(index)
    setOpen(true)
    setQuery(showArtists[index]?.artist ?? '')
    setSpotifyResults(null)
    setCreating(false)
    setTimeout(() => searchRef.current?.focus(), 0)
  }

  const pickIdentity = (identity: ArtistIdentity) => {
    if (linkingIndex !== null) {
      const current = showArtists[linkingIndex]
      if (!current) return close()
      // The stored entry stays the same entry; whether it is still the same act is asked below.
      onArtistsChange(showArtists.map((entry, i) => (i === linkingIndex
        ? { ...entryFromIdentity(identity, current.artist, current.position), ...(current.entry_id ? { entry_id: current.entry_id } : {}) }
        : entry)))
      showToast({ title: 'Artist linked', description: `"${current.artist}" now links to ${identity.artist_name}.`, type: 'success', duration: 3000 })
    } else {
      if (showArtists.length >= LINEUP_MAX) {
        showToast({ title: 'Lineup is full', description: `A lineup can list at most ${LINEUP_MAX} artists.`, type: 'error', duration: 4000 })
        return
      }
      const position = showArtists.length === 0 ? 'Headliner' : 'Support'
      onArtistsChange([...showArtists, entryFromIdentity(identity, identity.artist_name, position)])
      showToast({ title: 'Artist added', description: `"${identity.artist_name}" has been added to the lineup.`, type: 'success', duration: 3000 })
    }
    close()
  }

  const createIdentity = async (body: Record<string, unknown>) => {
    setBusy(true)
    setCreateError('')
    try {
      const response = await fetch('/api/artists/identities', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      })
      const data = await response.json().catch(() => ({}))
      if (!response.ok || !data.artist) throw new Error(data.error || 'Could not create the artist.')
      pickIdentity(data.artist as ArtistIdentity)
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Could not create the artist.'
      setCreateError(message)
      showToast({ title: 'Artist not added', description: message, type: 'error', duration: 4000 })
    } finally {
      setBusy(false)
    }
  }

  const searchSpotify = async () => {
    const text = query.trim()
    if (!text) return
    setSpotifySearching(true)
    try {
      const response = await fetch(`/api/artists/search?q=${encodeURIComponent(text.slice(0, 100))}`)
      const data = await response.json().catch(() => ({}))
      if (!response.ok) throw new Error(data.error || 'Spotify search failed.')
      setSpotifyResults(Array.isArray(data.artists) ? data.artists : [])
    } catch (error) {
      setSpotifyResults([])
      showToast({ title: 'Search failed', description: error instanceof Error ? error.message : 'Spotify search failed.', type: 'error', duration: 4000 })
    } finally {
      setSpotifySearching(false)
    }
  }

  const submitNew = () => {
    if (!newName.trim()) return setCreateError('Enter the artist name.')
    void createIdentity({ artist_name: newName.trim(), disambiguation: newNote.trim() || null })
  }

  const removeArtist = (index: number) => {
    const removed = showArtists[index]
    onArtistsChange(showArtists.filter((_, i) => i !== index))
    showToast({ title: 'Artist removed', description: `"${removed.artist}" has been removed from the lineup.`, type: 'success', duration: 3000 })
  }

  const unlink = (index: number) => {
    onArtistsChange(showArtists.map((entry, i) => (i === index
      ? { artist: entry.artist, position: entry.position, artist_id: null, spotify_id: '', spotify_url: '', ...(entry.entry_id ? { entry_id: entry.entry_id } : {}) }
      : entry)))
  }

  const move = (index: number, delta: -1 | 1) => {
    const target = index + delta
    if (target < 0 || target >= showArtists.length) return
    const next = [...showArtists]
    ;[next[index], next[target]] = [next[target], next[index]]
    onArtistsChange(next)
  }

  const setPosition = (index: number, position: ShowArtist['position']) =>
    onArtistsChange(showArtists.map((entry, i) => (i === index ? { ...entry, position } : entry)))

  const setBilledName = (index: number, name: string) =>
    onArtistsChange(showArtists.map((entry, i) => (i === index ? { ...entry, artist: name, same_act: undefined } : entry)))

  const setSameAct = (index: number, same: boolean) =>
    onArtistsChange(showArtists.map((entry, i) => (i === index ? { ...entry, same_act: same } : entry)))

  const filtering = showArtists.length > FILTER_FROM && filter.trim() !== ''
  const saved = new Map((savedArtists ?? []).flatMap((entry) => (entry.entry_id ? [[entry.entry_id, entry] as const] : [])))

  const current = identitySearch.q === query.trim() ? identitySearch : { state: 'loading' as const, items: [] as IdentityResult[] }
  const identities = current.items
  const identityState = current.state
  const linkedIds = new Set(showArtists.map((entry) => entry.artist_id).filter(Boolean))
  const knownSpotifyIds = new Set(identities.map((identity) => identity.spotify_id).filter(Boolean))
  const linkingName = linkingIndex !== null ? showArtists[linkingIndex]?.artist : null
  const resultCount = identities.length + (spotifyResults?.length ?? 0)

  return (
    <div className="space-y-4" data-slot="lineup-editor">
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-sm font-medium text-foreground">Lineup</h3>
        <Button type="button" variant="outline" size="sm" onClick={startAdding} aria-expanded={open && linkingIndex === null} aria-controls={panelId}>
          <Plus />
          Add artist
        </Button>
      </div>

      {open && (
        <div id={panelId} className="space-y-3 rounded-card border bg-muted/50 p-3">
          <p className="text-sm font-medium">
            {linkingName ? <>Link &ldquo;{linkingName}&rdquo; to an artist</> : 'Add an artist'}
          </p>
          <div className="flex gap-2">
            <SearchField
              ref={searchRef}
              value={query}
              onValueChange={(value) => { setQuery(value); setSpotifyResults(null) }}
              label="Search artists"
              placeholder="Search artists by name"
              maxLength={100}
              onKeyDown={(event) => {
                if (event.key === 'Enter') { event.preventDefault(); void searchSpotify() }
              }}
              wrapperClassName="flex-1"
            />
            <Button type="button" variant="outline" onClick={() => void searchSpotify()} disabled={spotifySearching || !query.trim()}>
              <Search />
              {spotifySearching ? 'Searching…' : 'Spotify'}
            </Button>
          </div>
          <p className="sr-only" role="status" aria-live="polite">
            {identityState === 'loading' ? 'Searching' : query.trim() ? `${resultCount} results` : ''}
          </p>

          {query.trim() && (
            <section aria-label="Artists in Show Tracker" className="space-y-2">
              <h4 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">In Show Tracker</h4>
              {identityState === 'error' && <p className="text-sm text-danger">Could not search artists. Try again.</p>}
              {identityState !== 'error' && identities.length === 0 && identityState !== 'loading' && (
                <p className="text-sm text-muted-foreground">No artist with that name yet.</p>
              )}
              <ul className="max-h-56 space-y-2 overflow-y-auto">
                {identities.map((identity) => {
                  const already = linkedIds.has(identity.id) && linkingIndex === null
                  return (
                    <li key={identity.id} className="flex items-center justify-between gap-2 rounded border bg-background p-2">
                      <ArtistThumb name={identity.artist_name} imageUrl={identity.image_url} size={32} />
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-medium">{identity.artist_name}</p>
                        <p className="truncate text-xs text-muted-foreground">
                          {artistIdentityLabel(identity)}
                          {typeof identity.lineup_count === 'number' && ` · ${identity.lineup_count} ${identity.lineup_count === 1 ? 'show' : 'shows'}`}
                          {identity.is_active ? ' · Tracked' : ''}
                        </p>
                      </div>
                      <Button type="button" size="sm" onClick={() => pickIdentity(identity)} disabled={already || busy}
                        aria-label={`${linkingIndex !== null ? 'Link to' : 'Add'} ${identity.artist_name}${identity.disambiguation ? ` (${identity.disambiguation})` : ''}`}>
                        {already ? 'Added' : linkingIndex !== null ? 'Link' : 'Add'}
                      </Button>
                    </li>
                  )
                })}
              </ul>
            </section>
          )}

          {spotifyResults && (
            <section aria-label="Spotify results" className="space-y-2">
              <h4 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">From Spotify</h4>
              {spotifyResults.length === 0 && <p className="text-sm text-muted-foreground">Spotify found no artists.</p>}
              <ul className="max-h-56 space-y-2 overflow-y-auto">
                {spotifyResults.filter((artist) => !knownSpotifyIds.has(artist.id)).map((artist) => (
                  <li key={artist.id} className="flex items-center justify-between gap-2 rounded border bg-background p-2">
                    <ArtistThumb name={artist.name} imageUrl={artist.images?.[0]?.url ?? null} size={32} />
                    <span className="min-w-0 flex-1 truncate text-sm font-medium">{artist.name}</span>
                    <Button type="button" size="sm" disabled={busy}
                      onClick={() => void createIdentity({ artist_name: artist.name, spotify_id: artist.id })}
                      aria-label={`${linkingIndex !== null ? 'Link to' : 'Add'} ${artist.name} from Spotify`}>
                      {linkingIndex !== null ? 'Link' : 'Add'}
                    </Button>
                  </li>
                ))}
              </ul>
            </section>
          )}

          {!creating ? (
            <Button type="button" variant="outline" size="sm" disabled={!query.trim() || busy}
              onClick={() => { setCreating(true); setNewName(query.trim()); setNewNote(''); setCreateError('') }}>
              <UserPlus />
              New artist without Spotify
            </Button>
          ) : (
            // A group, not a form: this editor sits inside the show form, and forms cannot nest.
            <div
              role="group"
              className="space-y-3 rounded border bg-background p-3"
              aria-label="New artist"
              onKeyDown={(event) => {
                if (event.key === 'Enter' && event.target instanceof HTMLInputElement) { event.preventDefault(); submitNew() }
              }}
            >
              <Field label="Artist name" required error={createError || undefined}>
                <Input value={newName} onChange={(event) => setNewName(event.target.value)} maxLength={200} required />
              </Field>
              <Field label="Note to tell artists apart" description="Optional, for example the city or genre. Shown wherever two artists share a name.">
                <Input value={newNote} onChange={(event) => setNewNote(event.target.value)} maxLength={80} />
              </Field>
              <div className="flex justify-end gap-2">
                <Button type="button" variant="ghost" size="sm" onClick={() => setCreating(false)}>Cancel</Button>
                <Button type="button" size="sm" disabled={busy} onClick={submitNew}>{busy ? 'Saving…' : linkingIndex !== null ? 'Create and link' : 'Create and add'}</Button>
              </div>
            </div>
          )}

          <div className="flex justify-end">
            <Button type="button" variant="ghost" size="sm" onClick={close}>Done</Button>
          </div>
        </div>
      )}

      {showArtists.length > FILTER_FROM && (
        <div className="space-y-1">
          <SearchField value={filter} onValueChange={setFilter} label="Filter this lineup" maxLength={100}
            onKeyDown={(event) => { if (event.key === 'Enter') event.preventDefault() }} />
          <p className="text-xs text-muted-foreground" role="status">
            {filtering ? 'Filtered. Clear the filter to reorder.' : `${showArtists.length} of ${LINEUP_MAX} artists`}
          </p>
        </div>
      )}

      {showArtists.length > 0 && (
        <ol className="space-y-2" aria-label="Lineup order">
          {showArtists.map((entry, index) => {
            const before = entry.entry_id ? saved.get(entry.entry_id) : undefined
            const asks = needsSameActAnswer(before, entry)
            if (filtering && !asks && !matchesSearch([entry.artist], filter)) return null
            return (
            <li key={entry.entry_id ?? `new-${index}`} className="flex flex-col gap-3 rounded border bg-background p-3 sm:flex-row sm:flex-wrap sm:items-start">
              <div className="flex min-w-0 flex-1 gap-3">
                <ArtistThumb name={entry.artist} imageUrl={entry.image_url ?? null} size={48} />
                <div className="min-w-0 flex-1 space-y-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <label className="sr-only" htmlFor={`${panelId}-billed-${index}`}>Billed name for artist {index + 1}</label>
                    <Input id={`${panelId}-billed-${index}`} value={entry.artist} maxLength={200}
                      onChange={(event) => setBilledName(index, event.target.value)} className="h-9 min-w-0 flex-1" />
                    {entry.artist_id
                      ? <Badge variant="success">Linked</Badge>
                      : <Badge variant="outline">Not linked</Badge>}
                  </div>
                  <SegmentedControl
                    label={`Billing for ${entry.artist}`}
                    value={entry.position}
                    onValueChange={(position) => setPosition(index, position)}
                    options={[...POSITIONS]}
                    className="h-9"
                  />
                </div>
              </div>
              <div className="flex shrink-0 flex-wrap gap-1 sm:justify-end">
                <IconButton type="button" label={`Move ${entry.artist} up`} variant="outline" onClick={() => move(index, -1)} disabled={filtering || index === 0}><ArrowUp /></IconButton>
                <IconButton type="button" label={`Move ${entry.artist} down`} variant="outline" onClick={() => move(index, 1)} disabled={filtering || index === showArtists.length - 1}><ArrowDown /></IconButton>
                <IconButton type="button" label={entry.artist_id ? `Change the artist ${entry.artist} links to` : `Link ${entry.artist} to an artist`} variant="outline" onClick={() => startLinking(index)}><Link2 /></IconButton>
                {entry.artist_id && (
                  <IconButton type="button" label={`Unlink ${entry.artist}`} variant="outline" onClick={() => unlink(index)}><Link2Off /></IconButton>
                )}
                <IconButton type="button" label={`Remove ${entry.artist}`} variant="outline" onClick={() => removeArtist(index)} className="text-danger hover:bg-danger/10"><Trash2 /></IconButton>
              </div>
              {asks && before && (
                <div className="space-y-1.5 rounded-control border border-warning p-2 sm:basis-full">
                  <p className="text-sm [overflow-wrap:anywhere]">Is this still the same act as &ldquo;{before.artist}&rdquo;?</p>
                  <SegmentedControl<'' | 'same' | 'different'>
                    label={`Is ${entry.artist} the same act as ${before.artist}?`}
                    value={entry.same_act === undefined ? '' : entry.same_act ? 'same' : 'different'}
                    onValueChange={(answer) => setSameAct(index, answer === 'same')}
                    options={[{ value: 'same', label: 'Same act' }, { value: 'different', label: 'Different act' }]}
                  />
                  <p className="text-xs text-muted-foreground">Same act keeps members&rsquo; artist selections. A different act starts without them.</p>
                </div>
              )}
            </li>
            )
          })}
        </ol>
      )}

      {showArtists.length === 0 && (
        <p className="py-4 text-center text-sm text-muted-foreground">No artists yet. Use &ldquo;Add artist&rdquo; to find or create one.</p>
      )}
    </div>
  )
}

function ArtistThumb({ name, imageUrl, size }: { name: string; imageUrl: string | null; size: 32 | 48 }) {
  const box = size === 32 ? 'size-8' : 'size-12'
  if (imageUrl && isTrustedArtworkUrl(imageUrl)) {
    return <Image src={imageUrl} alt="" width={size} height={size} className={`${box} shrink-0 rounded-control object-cover`} aria-hidden="true" data-artist={name} />
  }
  return (
    <div className={`${box} flex shrink-0 items-center justify-center rounded-control bg-muted`} aria-hidden="true">
      <Music className={size === 32 ? 'size-4 text-muted-foreground' : 'size-6 text-muted-foreground'} />
    </div>
  )
}
