'use client'

import { useEffect, useId, useRef, useState } from 'react'
import Image from 'next/image'
import { ArrowDown, ArrowUp, GripVertical, Layers, MoreHorizontal, Music, Pencil, Plus, Search, Trash2, UserPlus, UserSearch, UserX } from 'lucide-react'
import { Button, IconButton } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Input } from '@/components/ui/input'
import { Field } from '@/components/ui/form'
import { NativeSelect } from '@/components/ui/select'
import { SearchField } from '@/components/ui/search-field'
import { SegmentedControl } from '@/components/ui/segmented-control'
import { useToast } from '@/components/ui/toast'
import { failureText } from '@/lib/failure-text'
import type { ShowArtist } from '@/lib/types'
import { LINEUP_MAX, artistIdentityLabel, isTrustedArtworkUrl, needsSameActAnswer, type ArtistIdentity } from '@/lib/entities'
import { matchesSearch } from '@/lib/search'
import { partnersOf, SET_TAG_MAX, tidyGroups, withBackToBack, withSetTag } from '@/lib/lineup-display'
import { cn } from '@/lib/utils'
import { useArtistIdentityChoice } from '@/components/ArtistIdentityChoice'

// The lineup editor of Add and Edit Show (Phase 6, DEC-137). Every artist a member adds is an artist identity: an
// existing one, one created from a Spotify result, or a new one without Spotify (local and support acts). Billing and
// order are the member's; the billed name stays as entered even when the identity is renamed later. Entries saved
// before identities existed stay unresolved until a member links them; nothing is matched by name automatically.
// A row shows the artist, the billing control and Remove. Everything else is in its menu, where members read an
// identity as an "artist profile"; the drag handle is a pointer shortcut for Move up and Move down.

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

/** The set label and back-to-back group an entry keeps when it is relinked or unlinked: they belong to the set, not to the profile. */
function setDetailsOf(entry: ShowArtist): Pick<ShowArtist, 'set_tag' | 'b2b_group'> {
  return {
    ...(Object.hasOwn(entry, 'set_tag') ? { set_tag: entry.set_tag ?? null } : {}),
    ...(Object.hasOwn(entry, 'b2b_group') ? { b2b_group: entry.b2b_group ?? null } : {}),
  }
}

function entryFromIdentity(identity: ArtistIdentity, billedName: string, position: ShowArtist['position']): ShowArtist {
  return {
    artist: billedName,
    position,
    artist_id: identity.id,
    ...(identity.artist_name !== billedName ? { artist_name: identity.artist_name } : {}),
    spotify_id: identity.spotify_id ?? '',
    spotify_url: identity.spotify_url ?? '',
    ...(identity.image_url ? { image_url: identity.image_url } : {}),
  }
}

export function ShowArtistsManager({ showArtists, onArtistsChange: onChange, savedArtists }: ShowArtistsManagerProps) {
  // A back-to-back set left with one artist is no set (a removal, a replacement): the groups are tidied on every change.
  const onArtistsChange = (next: ShowArtist[]) => onChange(tidyGroups(next))
  // Rows whose set details (label, back-to-back) are open; a row that has either always shows them.
  const [detailsOpen, setDetailsOpen] = useState<ReadonlySet<string>>(new Set())
  const { showToast } = useToast()
  const { submit: postWithChoice, dialog: choiceDialog } = useArtistIdentityChoice()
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
  const addRef = useRef<HTMLButtonElement | null>(null)
  // An addition or a removal takes the pressed control away: the keyboard goes to where the work goes on, never to the top of the form.
  const focusNext = (target: () => HTMLElement | null | undefined) => setTimeout(() => (target() ?? addRef.current)?.focus(), 0)
  const [filter, setFilter] = useState('')
  /** Index of the entry whose billed name is being typed. */
  const [editing, setEditing] = useState<number | null>(null)
  const [drag, setDrag] = useState<{ from: number; to: number } | null>(null)
  const listRef = useRef<HTMLOListElement | null>(null)
  /** Where focus goes when a row menu closes, instead of back to its button. */
  const focusAfterMenu = useRef<(() => void) | null>(null)
  const pointer = useRef<{ y: number; scroller: HTMLElement | null; timer: number } | null>(null)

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
    focusAfterMenu.current = () => searchRef.current?.focus()
  }

  const pickIdentity = (identity: ArtistIdentity) => {
    if (linkingIndex !== null) {
      const current = showArtists[linkingIndex]
      if (!current) return close()
      // The stored entry stays the same entry; whether it is still the same act is asked below.
      onArtistsChange(showArtists.map((entry, i) => (i === linkingIndex
        ? { ...entryFromIdentity(identity, current.artist, current.position), ...(current.entry_id ? { entry_id: current.entry_id } : {}), ...setDetailsOf(current) }
        : entry)))
      showToast({ title: 'Artist linked', description: `"${current.artist}" is now linked to ${identity.artist_name}.`, type: 'success', duration: 3000 })
    } else {
      if (showArtists.length >= LINEUP_MAX) {
        showToast({ title: 'Lineup is full', description: `A lineup can list at most ${LINEUP_MAX} artists.`, type: 'error', duration: 4000 })
        return
      }
      const position = showArtists.length === 0 ? 'Headliner' : 'Support'
      onArtistsChange([...showArtists, entryFromIdentity(identity, identity.artist_name, position)])
      showToast({ title: 'Artist added', description: `"${identity.artist_name}" has been added to the lineup${linkedIds.has(identity.id) ? ' again, as a second set' : ''}.`, type: 'success', duration: 3000 })
    }
    const linked = linkingIndex
    close()
    focusNext(() => linked === null ? null : listRef.current?.querySelector<HTMLElement>(`[data-row-menu="${linked}"]`))
  }

  const createIdentity = async (body: Record<string, unknown>) => {
    setBusy(true)
    setCreateError('')
    try {
      const response = await postWithChoice('/api/artists/identities', body)
      if (!response) return
      const data = await response.json().catch(() => ({}))
      if (!response.ok || !data.artist) throw new Error(data.error || 'Could not create the artist.')
      pickIdentity(data.artist as ArtistIdentity)
    } catch (error) {
      const message = failureText(error, 'Could not create the artist.')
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
      showToast({ title: 'Search failed', description: failureText(error, 'Spotify search failed.'), type: 'error', duration: 4000 })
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
    setEditing(null)
    // The artist search below is aimed at a row by its position, which a removal changes.
    if (linkingIndex !== null) close()
    onArtistsChange(showArtists.filter((_, i) => i !== index))
    showToast({ title: 'Artist removed', description: `"${removed.artist}" has been removed from the lineup.`, type: 'success', duration: 3000 })
    focusNext(() => { const rest = listRef.current?.querySelectorAll<HTMLElement>('[data-row-remove]'); return rest?.[Math.min(index, rest.length - 1)] })
  }

  const unlink = (index: number) => {
    onArtistsChange(showArtists.map((entry, i) => (i === index
      ? { artist: entry.artist, position: entry.position, artist_id: null, spotify_id: '', spotify_url: '', ...(entry.entry_id ? { entry_id: entry.entry_id } : {}), ...setDetailsOf(entry) }
      : entry)))
  }

  const move = (from: number, to: number) => {
    if (from === to || to < 0 || to >= showArtists.length) return
    const next = [...showArtists]
    next.splice(to, 0, ...next.splice(from, 1))
    setEditing(null)
    if (linkingIndex !== null) close()
    onArtistsChange(next)
  }

  const focusRowMenu = (index: number) => listRef.current?.querySelector<HTMLElement>(`[data-row-menu="${index}"]`)?.focus()

  const moveFromMenu = (from: number, to: number) => {
    move(from, to)
    focusAfterMenu.current = () => focusRowMenu(to)
  }

  const editName = (index: number) => {
    setEditing(index)
    focusAfterMenu.current = () => document.getElementById(`${panelId}-billed-${index}`)?.focus()
  }

  const onMenuClosed = (event: Event) => {
    const next = focusAfterMenu.current
    if (!next) return
    focusAfterMenu.current = null
    event.preventDefault()
    next()
  }

  // Dragging only marks where the entry would go; the lineup changes once, on release.
  const dragOver = () => {
    const state = pointer.current
    const list = listRef.current
    if (!state || !list) return
    const rows = [...list.children]
    const under = rows.findIndex((row) => state.y < row.getBoundingClientRect().bottom)
    const to = under === -1 ? rows.length - 1 : under
    setDrag((current) => (current && current.to !== to ? { ...current, to } : current))
  }

  const stopDragging = () => {
    if (pointer.current) window.clearInterval(pointer.current.timer)
    pointer.current = null
    setDrag(null)
  }

  const startDrag = (event: React.PointerEvent<HTMLElement>, index: number) => {
    if (event.button !== 0) return
    event.preventDefault()
    event.currentTarget.setPointerCapture?.(event.pointerId)
    let scroller = listRef.current?.parentElement ?? null
    while (scroller && !/auto|scroll/.test(getComputedStyle(scroller).overflowY)) scroller = scroller.parentElement
    // A long lineup scrolls while the pointer rests near the top or bottom of the dialog.
    const timer = window.setInterval(() => {
      const state = pointer.current
      if (!state?.scroller) return
      const box = state.scroller.getBoundingClientRect()
      const step = state.y < box.top + 56 ? -12 : state.y > box.bottom - 56 ? 12 : 0
      if (!step) return
      state.scroller.scrollTop += step
      dragOver()
    }, 30)
    pointer.current = { y: event.clientY, scroller, timer }
    setDrag({ from: index, to: index })
  }

  const moveDrag = (event: React.PointerEvent) => {
    if (!pointer.current) return
    pointer.current.y = event.clientY
    dragOver()
  }

  const endDrag = () => {
    const done = drag
    stopDragging()
    if (done) move(done.from, done.to)
  }

  const cancelDrag = stopDragging

  useEffect(() => () => { if (pointer.current) window.clearInterval(pointer.current.timer) }, [])

  const setPosition = (index: number, position: ShowArtist['position']) =>
    onArtistsChange(showArtists.map((entry, i) => (i === index ? { ...entry, position } : entry)))

  const setBilledName = (index: number, name: string) =>
    onArtistsChange(showArtists.map((entry, i) => {
      if (i !== index) return entry
      const { artist_name = entry.artist, ...rest } = entry
      // The linked artist's own name stays known while the billing is typed; the same name again leaves the entry as it was.
      return { ...rest, artist: name, ...(entry.artist_id && artist_name !== name ? { artist_name } : {}), same_act: undefined }
    }))

  const setTag = (index: number, tag: string) => onArtistsChange(withSetTag(showArtists, index, tag))
  const setPartner = (index: number, partner: number | null) => onArtistsChange(withBackToBack(showArtists, index, partner))
  const toggleDetails = (key: string) => setDetailsOpen((open) => { const next = new Set(open); if (!next.delete(key)) next.add(key); return next })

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
        <Button type="button" variant="outline" size="sm" onClick={startAdding} ref={addRef} aria-expanded={open && linkingIndex === null} aria-controls={panelId}>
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
                  // An artist already in the lineup can be added again: one act can play two sets on the same day (V2.1 repeat sets).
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
                      <Button type="button" size="sm" variant={already ? 'outline' : 'default'} onClick={() => pickIdentity(identity)} disabled={busy}
                        aria-label={`${linkingIndex !== null ? 'Use' : already ? 'Add again' : 'Add'} ${identity.artist_name}${identity.disambiguation ? ` (${identity.disambiguation})` : ''}`}>
                        {linkingIndex !== null ? 'Use' : already ? 'Add again' : 'Add'}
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
                      aria-label={`${linkingIndex !== null ? 'Use' : 'Add'} ${artist.name} from Spotify`}>
                      {linkingIndex !== null ? 'Use' : 'Add'}
                    </Button>
                  </li>
                ))}
              </ul>
            </section>
          )}

          {!creating ? (
            <Button type="button" variant="outline" size="sm" disabled={!query.trim() || busy}
              onClick={() => { setCreating(true); setNewName(query.trim()); setNewNote(''); setCreateError(''); focusNext(() => document.getElementById(`${panelId}-new-name`)) }}>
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
                <Input id={`${panelId}-new-name`} value={newName} onChange={(event) => setNewName(event.target.value)} maxLength={200} required />
              </Field>
              <Field label="Note to tell artists apart" description="Optional, for example the city or genre. Shown wherever two artists share a name.">
                <Input value={newNote} onChange={(event) => setNewNote(event.target.value)} maxLength={80} />
              </Field>
              <div className="flex justify-end gap-2">
                <Button type="button" variant="ghost" size="sm" onClick={() => { setCreating(false); focusNext(() => searchRef.current) }}>Cancel</Button>
                <Button type="button" size="sm" disabled={busy} onClick={submitNew}>{busy ? 'Saving…' : linkingIndex !== null ? 'Create and use' : 'Create and add'}</Button>
              </div>
            </div>
          )}

          <div className="flex justify-end">
            <Button type="button" variant="ghost" size="sm" onClick={() => { close(); focusNext(() => null) }}>Done</Button>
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
        <ol ref={listRef} className="space-y-2" aria-label="Lineup order">
          {showArtists.map((entry, index) => {
            const before = entry.entry_id ? saved.get(entry.entry_id) : undefined
            const asks = needsSameActAnswer(before, entry)
            if (filtering && !asks && !matchesSearch([entry.artist], filter)) return null
            const naming = editing === index || !entry.artist.trim()
            const rowKey = entry.entry_id ?? `new-${index}`
            const partners = partnersOf(showArtists, index)
            const showDetails = detailsOpen.has(rowKey) || Boolean(entry.set_tag) || partners.length > 0
            const dropEdge = drag && drag.to === index && drag.from !== index ? (drag.to < drag.from ? 'above' : 'below') : undefined
            return (
            <li key={entry.entry_id ?? `new-${index}`} data-drop={dropEdge}
              className={cn(
                'relative grid grid-cols-[auto_auto_minmax(0,1fr)_auto] items-center gap-2 rounded-card border bg-background p-2',
                "[grid-template-areas:'grip_art_name_remove'_'seg_seg_seg_more']",
                "sm:grid-cols-[auto_auto_minmax(0,1fr)_auto_auto] sm:p-3 sm:[grid-template-areas:'grip_art_name_more_remove'_'grip_art_seg_more_remove']",
                drag?.from === index && 'opacity-50',
                dropEdge === 'above' && 'before:absolute before:inset-x-0 before:-top-1.5 before:h-0.5 before:rounded-full before:bg-primary',
                dropEdge === 'below' && 'after:absolute after:inset-x-0 after:-bottom-1.5 after:h-0.5 after:rounded-full after:bg-primary',
              )}>
              {/* Pointer-only: keyboard and screen reader users reorder with Move up and Move down in the menu. */}
              {showArtists.length > 1 && !filtering && (
                <span aria-hidden="true" data-slot="drag-handle" title="Drag to reorder"
                  className="-mx-1 flex h-11 w-7 cursor-grab touch-none select-none items-center justify-center text-muted-foreground [grid-area:grip] active:cursor-grabbing max-[359px]:hidden"
                  onPointerDown={(event) => startDrag(event, index)} onPointerMove={moveDrag} onPointerUp={endDrag} onPointerCancel={cancelDrag}>
                  <GripVertical className="size-4" />
                </span>
              )}
              <div className="[grid-area:art]">
                <ArtistThumb name={entry.artist} imageUrl={entry.image_url ?? null} size={48} />
              </div>
              <div className="min-w-0 [grid-area:name]">
                {naming ? (
                  <>
                    <label className="sr-only" htmlFor={`${panelId}-billed-${index}`}>Billed name for artist {index + 1}</label>
                    <Input id={`${panelId}-billed-${index}`} value={entry.artist} maxLength={200} className="min-w-0"
                      onChange={(event) => setBilledName(index, event.target.value)}
                      onFocus={() => setEditing(index)}
                      onBlur={() => setEditing(null)}
                      onKeyDown={(event) => {
                        if (event.key !== 'Enter') return
                        event.preventDefault()
                        setEditing(null)
                        setTimeout(() => focusRowMenu(index), 0)
                      }} />
                  </>
                ) : (
                  <p className="text-base font-medium leading-snug text-foreground [overflow-wrap:anywhere]">{entry.artist}</p>
                )}
              </div>
              <SegmentedControl
                label={`Billing for ${entry.artist}`}
                value={entry.position}
                onValueChange={(position) => setPosition(index, position)}
                options={[...POSITIONS]}
                className="w-full min-w-0 [grid-area:seg] [&>label]:px-1.5 sm:h-9 sm:w-fit sm:[&>label]:px-3.5"
              />
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <IconButton type="button" label={`More options for ${entry.artist}`} data-row-menu={index} className="justify-self-end [grid-area:more]"><MoreHorizontal /></IconButton>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" collisionPadding={8} onCloseAutoFocus={onMenuClosed}>
                  <DropdownMenuItem onSelect={() => editName(index)}><Pencil />Edit name</DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => startLinking(index)}><UserSearch />{entry.artist_id ? 'Change linked artist' : 'Link to an artist'}</DropdownMenuItem>
                  {entry.artist_id && <DropdownMenuItem onSelect={() => unlink(index)}><UserX />Unlink artist</DropdownMenuItem>}
                  <DropdownMenuItem onSelect={() => toggleDetails(rowKey)}><Layers />Set details</DropdownMenuItem>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem disabled={filtering || index === 0} onSelect={() => moveFromMenu(index, index - 1)}><ArrowUp />Move up</DropdownMenuItem>
                  <DropdownMenuItem disabled={filtering || index === showArtists.length - 1} onSelect={() => moveFromMenu(index, index + 1)}><ArrowDown />Move down</DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
              <IconButton type="button" data-row-remove="" label={`Remove ${entry.artist}`} variant="outline" onClick={() => removeArtist(index)} className="text-danger [grid-area:remove] hover:bg-danger/10"><Trash2 /></IconButton>
              {showDetails && (
                <div className="col-span-full grid gap-2 rounded-control border border-border p-2 sm:grid-cols-2" data-slot="set-details">
                  <Field label="Set label" description="Optional. For example Detox or Sunrise set. The artist stays the same artist.">
                    <Input value={entry.set_tag ?? ''} maxLength={SET_TAG_MAX}
                      onChange={(event) => setTag(index, event.target.value)} />
                  </Field>
                  <Field label="Back-to-back with" description={partners.length > 1 ? `One joint set with ${partners.map((i) => showArtists[i].artist).join(', ')}.` : 'Optional. Artists who play one joint set count as one set.'}>
                    <NativeSelect value={partners.length ? String(partners[0]) : ''}
                      onChange={(event) => setPartner(index, event.target.value === '' ? null : Number(event.target.value))}>
                      <option value="">Plays alone</option>
                      {showArtists.map((other, i) => (i === index ? null : <option key={other.entry_id ?? `new-${i}`} value={String(i)}>{other.artist || `Artist ${i + 1}`}</option>))}
                    </NativeSelect>
                  </Field>
                </div>
              )}
              {asks && before && (
                <div className="col-span-full space-y-1.5 rounded-control border border-warning p-2">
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
      {choiceDialog}
    </div>
  )
}

function ArtistThumb({ name, imageUrl, size }: { name: string; imageUrl: string | null; size: 32 | 48 }) {
  const box = size === 32 ? 'size-8' : 'size-12'
  if (imageUrl && isTrustedArtworkUrl(imageUrl)) {
    return <Image src={imageUrl} alt="" width={size} height={size} className={`${box} shrink-0 rounded-full object-cover`} aria-hidden="true" data-artist={name} />
  }
  return (
    <div className={`${box} flex shrink-0 items-center justify-center rounded-full bg-muted`} aria-hidden="true">
      <Music className={size === 32 ? 'size-4 text-muted-foreground' : 'size-6 text-muted-foreground'} />
    </div>
  )
}
