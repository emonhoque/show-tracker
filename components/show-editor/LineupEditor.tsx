'use client'

// The lineup of the one show form (V2.2.5): a compact row for every artist, everything else about a set under its options button.
// Every artist a member adds is an artist profile (DEC-137): one that exists, one made from a Spotify result, or a new one without Spotify.
// The billed name stays as entered. An entry without a profile stays that way until somebody links it; nothing is matched by name.
import { useEffect, useId, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react'
import Image from 'next/image'
import { ArrowDown, ArrowUp, CopyPlus, GripVertical, Link2, Link2Off, MoreHorizontal, Music, Plus, Search, Trash2, UserPlus } from 'lucide-react'
import type { ArtistOption, ChosenArtist, ShowEditorLookups, SpotifyOption } from '@/components/show-editor/lookups'
import { Button, IconButton } from '@/components/ui/button'
import { Field } from '@/components/ui/form'
import { Input } from '@/components/ui/input'
import { SearchField } from '@/components/ui/search-field'
import { SegmentedControl } from '@/components/ui/segmented-control'
import { NativeSelect } from '@/components/ui/select'
import { LINEUP_MAX, artistIdentityLabel, isTrustedArtworkUrl, needsSameActAnswer } from '@/lib/entities'
import { failureText } from '@/lib/failure-text'
import { SET_TAG_MAX, partnersOf, tidyGroups, withBackToBack, withSetTag } from '@/lib/lineup-display'
import { matchesSearch } from '@/lib/search'
import { secondSet, toEditorArtist, type EditorArtist } from '@/lib/show-editor/draft'
import { clockLabel } from '@/lib/show-start-times'
import type { ShowArtist } from '@/lib/types'

/** Above this many artists the lineup can be filtered. */
const FILTER_FROM = 20
const BILLING = ['Headliner', 'Support', 'Local'] as const

type Lineup = readonly EditorArtist[]

export function LineupEditor({ lineup, onChange, saved = [], lookups, problem, disabled, notice }: {
  lineup: Lineup
  /** A change is a function of the latest lineup: an artist that is created takes a while, and the form goes on meanwhile. */
  onChange: (change: (lineup: Lineup) => EditorArtist[]) => void
  /** The lineup as stored: a renamed or relinked entry asks whether it is the same act. */
  saved?: readonly ShowArtist[]
  lookups: ShowEditorLookups
  problem: (key: string) => string | undefined
  disabled?: boolean
  notice?: ReactNode
}) {
  const id = useId()
  const [adding, setAdding] = useState(false)
  const [opened, setOpened] = useState<ReadonlySet<string>>(new Set())
  const [linking, setLinking] = useState<string | null>(null)
  const [filter, setFilter] = useState('')
  const [said, setSaid] = useState('')
  const list = useRef<HTMLOListElement>(null)
  const addButton = useRef<HTMLButtonElement>(null)

  // A back-to-back set left with one artist is none: the groups are tidied with every change.
  const change = (next: (lineup: Lineup) => EditorArtist[]) => onChange((now) => tidyGroups(next(now)))
  const patch = (key: string, values: Partial<EditorArtist>) => change((now) => now.map((entry) => (entry.key === key ? { ...entry, ...values } : entry)))
  const row = (index: number) => list.current?.querySelectorAll<HTMLElement>('[data-options]')[index]
  /** A change can take the pressed control away. The keyboard then goes on beside it, never back to the top of the form. */
  const focusSoon = (target: () => HTMLElement | null | undefined) => setTimeout(() => (target() ?? addButton.current)?.focus(), 0)

  const move = (from: number, to: number) => {
    if (from === to || to < 0 || to >= lineup.length) return
    change((now) => { const next = [...now]; next.splice(to, 0, ...next.splice(from, 1)); return next })
    setSaid(`${lineup[from].artist} is now number ${to + 1}`)
  }
  const { drag, handle } = useRowDrag(list, move)
  const toggle = (key: string) => {
    if (linking === key) setLinking(null)
    setOpened((now) => { const next = new Set(now); if (!next.delete(key)) next.add(key); return next })
  }
  const full = lineup.length >= LINEUP_MAX
  const add = (artist: ChosenArtist) => {
    change((now) => (now.length >= LINEUP_MAX ? [...now] : [...now, toEditorArtist(entryOf(artist, artist.artist_name, now.length === 0 ? 'Headliner' : 'Support'))]))
    setSaid(`${artist.artist_name} added`)
  }
  const link = (key: string, artist: ChosenArtist) => {
    // The entry stays the entry it was, with its set; whether it is still the same act is asked in the row.
    change((now) => now.map((entry) => (entry.key === key ? { ...entry, ...entryOf(artist, entry.artist, entry.position), image_url: artist.image_url ?? undefined, artist_slug: undefined, same_act: undefined } : entry)))
    setLinking(null)
    focusSoon(() => row(lineup.findIndex((entry) => entry.key === key)))
  }
  const remove = (index: number) => {
    const { key, artist } = lineup[index]
    change((now) => now.filter((entry) => entry.key !== key))
    setSaid(`${artist || 'Artist'} removed`)
    focusSoon(() => row(Math.min(index, lineup.length - 2)))
  }

  const long = lineup.length > FILTER_FROM
  const filtering = long && filter.trim() !== ''
  const before = new Map(saved.flatMap((entry) => (entry.entry_id ? [[entry.entry_id, entry] as const] : [])))
  const linked = new Set(lineup.flatMap((entry) => (entry.artist_id ? [entry.artist_id] : [])))

  return (
    <div className="show-editor-lineup" data-slot="lineup-editor">
      <div className="show-editor-lineup-head">
        <h3>Lineup{long ? <span> {lineup.length} of {LINEUP_MAX}</span> : null}</h3>
        <Button ref={addButton} type="button" variant="ghost" size="sm" aria-expanded={adding} aria-controls={`${id}-add`} disabled={disabled || full}
          onClick={() => setAdding((now) => !now)}><Plus />Add artist</Button>
      </div>
      <p className="sr-only" role="status">{said}</p>
      {notice}

      {adding && (
        <div id={`${id}-add`} role="group" aria-label="Add an artist" className="show-editor-inset">
          <ArtistSearch lookups={lookups} linked={linked} onChoose={add} onDone={() => { setAdding(false); focusSoon(() => addButton.current) }} />
          {full && <p className="show-editor-hint">A lineup holds {LINEUP_MAX} artists.</p>}
        </div>
      )}

      {long && (
        <SearchField value={filter} onValueChange={setFilter} label="Filter this lineup" maxLength={100} onKeyDown={(event) => { if (event.key === 'Enter') event.preventDefault() }} />
      )}
      {filtering && <p className="show-editor-hint" role="status">Clear the filter to change the order.</p>}

      {lineup.length === 0 && !adding && <p className="show-editor-hint">No artists yet.</p>}
      {lineup.length > 0 && (
        <ol ref={list} className="show-editor-acts" aria-label="Lineup order">
          {lineup.map((entry, index) => {
            const wrong = problem(entry.key)
            const stored = entry.entry_id ? before.get(entry.entry_id) : undefined
            const asks = needsSameActAnswer(stored, entry)
            if (filtering && !asks && !wrong && !matchesSearch([entry.artist], filter)) return null
            const open = opened.has(entry.key) || !entry.artist.trim() || Boolean(wrong && !asks)
            const name = entry.artist || `Artist ${index + 1}`
            const panel = `${id}-${entry.key}`
            return (
              <li key={entry.key} className="show-editor-act" data-field={`lineup:${entry.key}`} data-invalid={wrong ? '' : undefined}
                data-dragged={drag?.from === index ? '' : undefined} data-drop={drag && drag.to === index && drag.from !== index ? (drag.to < drag.from ? 'above' : 'below') : undefined}>
                <div className="show-editor-act-row">
                  {/* For a pointer only: Up and Down in the options do the same for everybody. */}
                  <span aria-hidden="true" className="show-editor-grip" data-off={lineup.length < 2 || filtering || disabled ? '' : undefined} {...handle(index)}><GripVertical /></span>
                  <ArtistThumb imageUrl={entry.image_url ?? null} />
                  <div className="show-editor-act-name">
                    <strong>{name}</strong>
                    {summaryOf(lineup, index).map((text) => <small key={text}>{text}</small>)}
                  </div>
                  <select className="show-editor-billing" value={entry.position} disabled={disabled} aria-label={`Billing of ${name}`}
                    onChange={(event) => patch(entry.key, { position: event.target.value as ShowArtist['position'] })}>
                    {BILLING.map((position) => <option key={position}>{position}</option>)}
                  </select>
                  <IconButton type="button" variant="ghost" data-options="" label={`Options for ${name}`} aria-expanded={open} aria-controls={panel} disabled={disabled} onClick={() => toggle(entry.key)}><MoreHorizontal /></IconButton>
                </div>

                {asks && stored && (
                  <div className="show-editor-act-ask" data-ask="">
                    <p>Is this still the same act as “{stored.artist}”?</p>
                    <SegmentedControl<'' | 'same' | 'different'> label={`Is ${name} the same act as ${stored.artist}?`} value={entry.same_act === undefined ? '' : entry.same_act ? 'same' : 'different'}
                      onValueChange={(answer) => patch(entry.key, { same_act: answer === 'same' })} options={[{ value: 'same', label: 'Same act' }, { value: 'different', label: 'Different act' }]} />
                    <p className="show-editor-hint">A different act starts without the members who picked the old one.</p>
                  </div>
                )}
                {wrong && <p role="alert" className="show-editor-act-problem">{wrong}</p>}

                {open && (
                  <div id={panel} role="group" aria-label={`Options for ${name}`} className="show-editor-act-more">
                    {linking === entry.key ? (
                      <ArtistSearch lookups={lookups} start={entry.artist} choose="Use" onChoose={(artist) => link(entry.key, artist)} onDone={() => { setLinking(null); focusSoon(() => row(index)) }} />
                    ) : (
                      <>
                        <SetFields lineup={lineup} index={index} disabled={disabled} wrong={Boolean(wrong)} onPatch={(values) => patch(entry.key, values)}
                          onTag={(tag) => change((now) => withSetTag(now, now.findIndex((other) => other.key === entry.key), tag))}
                          onPartner={(partner) => change((now) => withBackToBack(now, now.findIndex((other) => other.key === entry.key), partner === null ? null : now.findIndex((other) => other.key === partner)))} />
                        <div className="show-editor-actions">
                          <Button type="button" variant="outline" size="sm" disabled={index === 0 || filtering} onClick={() => { move(index, index - 1); focusSoon(() => row(index - 1)) }}><ArrowUp />Up</Button>
                          <Button type="button" variant="outline" size="sm" disabled={index === lineup.length - 1 || filtering} onClick={() => { move(index, index + 1); focusSoon(() => row(index + 1)) }}><ArrowDown />Down</Button>
                          <Button type="button" variant="outline" size="sm" disabled={full} onClick={() => { change((now) => secondSet(now, entry.key)); setSaid(`Second set of ${name} added`) }}><CopyPlus />Second set</Button>
                          <Button type="button" variant="outline" size="sm" onClick={() => setLinking(entry.key)}><Link2 />{entry.artist_id ? 'Change artist' : 'Link artist'}</Button>
                          {entry.artist_id && (
                            <Button type="button" variant="outline" size="sm" onClick={() => patch(entry.key, { artist_id: null, artist_name: undefined, artist_slug: undefined, spotify_id: '', spotify_url: '', image_url: undefined, same_act: undefined })}><Link2Off />Unlink</Button>
                          )}
                          <Button type="button" variant="outline" size="sm" className="text-danger hover:bg-danger/10" onClick={() => remove(index)}><Trash2 />Remove</Button>
                        </div>
                      </>
                    )}
                  </div>
                )}
              </li>
            )
          })}
        </ol>
      )}
    </div>
  )
}

function entryOf(artist: ChosenArtist, billed: string, position: ShowArtist['position']): ShowArtist {
  return {
    // The artist's own name, where the billing differs: the title suggestion goes by it. It is never saved with the show.
    artist_name: artist.id && artist.artist_name !== billed ? artist.artist_name : undefined,
    artist: billed, position, artist_id: artist.id, spotify_id: artist.spotify_id ?? '', spotify_url: artist.spotify_url ?? '',
    ...(artist.image_url ? { image_url: artist.image_url } : {}),
  }
}

/** What the options of an artist hold, said in the row while they are closed. */
function summaryOf(lineup: Lineup, index: number): string[] {
  const entry = lineup[index]
  const partners = partnersOf(lineup, index).map((other) => lineup[other].artist)
  const time = entry.timetable ?? (entry.start ? `${clockLabel(entry.start)}${entry.end ? ` to ${clockLabel(entry.end)}` : ''}` : '')
  return [
    [entry.set_tag?.trim(), time, partners.length > 0 && `b2b ${partners.join(', ')}`].filter(Boolean).join(' · '),
    entry.artist_id === null && !entry.spotify_id ? 'Not linked to an artist' : '',
  ].filter(Boolean)
}

function SetFields({ lineup, index, disabled, wrong, onPatch, onTag, onPartner }: {
  lineup: Lineup
  index: number
  disabled?: boolean
  wrong: boolean
  onPatch: (values: Partial<EditorArtist>) => void
  onTag: (tag: string) => void
  onPartner: (key: string | null) => void
}) {
  const entry = lineup[index]
  const partners = partnersOf(lineup, index)
  return (
    <>
      <div className="show-editor-pair">
        <Field label="Billed as">
          <Input value={entry.artist} maxLength={200} disabled={disabled} aria-invalid={wrong && !entry.artist.trim() ? true : undefined} onChange={(event) => onPatch({ artist: event.target.value, artist_name: entry.artist_id ? entry.artist_name ?? entry.artist : undefined, same_act: undefined })} onKeyDown={noSubmit} />
        </Field>
        <Field label="Set label">
          <Input value={entry.set_tag ?? ''} maxLength={SET_TAG_MAX} placeholder="Sunrise set" disabled={disabled} onChange={(event) => onTag(event.target.value)} onKeyDown={noSubmit} />
        </Field>
      </div>
      {entry.timetable ? (
        <p className="show-editor-hint">Set time: {entry.timetable}. Change it in the timetable of the show.</p>
      ) : (
        <div className="show-editor-pair">
          <Field label="Set starts">
            <Input type="time" value={entry.start} disabled={disabled} aria-invalid={wrong && entry.end && !entry.start ? true : undefined} onChange={(event) => onPatch({ start: event.target.value })} />
          </Field>
          <Field label="Set ends">
            <Input type="time" value={entry.end} disabled={disabled} onChange={(event) => onPatch({ end: event.target.value })} />
          </Field>
        </div>
      )}
      {lineup.length > 1 && (
        <Field label="Back-to-back with" description={partners.length > 1 ? `One joint set with ${partners.map((other) => lineup[other].artist).join(', ')}.` : undefined}>
          <NativeSelect value={partners.length > 0 ? lineup[partners[0]].key : ''} disabled={disabled} onChange={(event) => onPartner(event.target.value || null)}>
            <option value="">Plays alone</option>
            {lineup.map((other, at) => (at === index ? null : <option key={other.key} value={other.key}>{other.artist || `Artist ${at + 1}`}</option>))}
          </NativeSelect>
        </Field>
      )}
    </>
  )
}

const noSubmit = (event: KeyboardEvent) => { if (event.key === 'Enter') event.preventDefault() }

/** Finds an artist: this application's own while typing, Spotify only when asked (its searches are limited), or a new one without Spotify. */
export function ArtistSearch({ lookups, start = '', choose = 'Add', linked, onChoose, onDone }: {
  lookups: ShowEditorLookups
  start?: string
  choose?: 'Add' | 'Use'
  /** Artists in the lineup already; adding one again is its second set. */
  linked?: ReadonlySet<string>
  onChoose: (artist: ChosenArtist) => void
  onDone: () => void
}) {
  const [query, setQuery] = useState(start)
  const [found, setFound] = useState<{ q: string; failed: boolean; items: ArtistOption[] }>({ q: '', failed: false, items: [] })
  const [spotify, setSpotify] = useState<{ q: string; items: SpotifyOption[] } | null>(null)
  const [searching, setSearching] = useState(false)
  const [note, setNote] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const field = useRef<HTMLInputElement>(null)
  const text = query.trim().slice(0, 100)

  useEffect(() => { field.current?.focus() }, [])
  useEffect(() => {
    if (!text) return
    const controller = new AbortController()
    const timer = setTimeout(() => {
      lookups.searchArtists(text, controller.signal)
        .then((items) => setFound({ q: text, failed: false, items }))
        .catch((caught: Error) => { if (caught.name !== 'AbortError') setFound({ q: text, failed: true, items: [] }) })
    }, 250)
    return () => { controller.abort(); clearTimeout(timer) }
  }, [text, lookups])

  const chosen = (artist: ChosenArtist) => {
    onChoose(artist)
    setQuery('')
    setSpotify(null)
    setNote(null)
    setError('')
    field.current?.focus()
  }
  const create = async (name: string, spotifyId: string | null) => {
    setBusy(true)
    setError('')
    try {
      const artist = await lookups.createArtist({ name, note: spotifyId ? '' : (note ?? '').trim(), spotify_id: spotifyId })
      if (artist) chosen(artist)
    } catch (caught) { setError(failureText(caught, 'Could not add the artist.')) } finally { setBusy(false) }
  }
  const askSpotify = async () => {
    if (!text || searching) return
    setSearching(true)
    setError('')
    try { setSpotify({ q: text, items: await lookups.searchSpotify(text) }) } catch (caught) { setError(failureText(caught, 'Spotify search failed.')) } finally { setSearching(false) }
  }

  const answered = found.q === text && text !== ''
  const own = answered ? found.items : []
  const known = new Set(own.flatMap((artist) => (artist.spotify_id ? [artist.spotify_id] : [])))
  const theirs = spotify?.q === text ? spotify.items.filter((artist) => !known.has(artist.id)) : null

  return (
    <div className="show-editor-find">
      <div className="show-editor-find-head">
        <SearchField ref={field} value={query} onValueChange={(value) => { setQuery(value); setNote(null) }} label="Search artists" placeholder="Artist name" maxLength={100} wrapperClassName="flex-1"
          onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); void askSpotify() } }} />
        <Button type="button" variant="ghost" size="sm" onClick={onDone}>{choose === 'Use' ? 'Cancel' : 'Done'}</Button>
      </div>
      <p className="sr-only" role="status">{answered ? `${own.length + (theirs?.length ?? 0)} artists found` : ''}</p>
      {text && (
        <div className="show-editor-results">
          {own.length > 0 && <h4>In Show Tracker</h4>}
          {own.map((artist) => {
            const again = linked?.has(artist.id)
            const facts = [artistIdentityLabel(artist), artist.lineup_count ? `${artist.lineup_count} ${artist.lineup_count === 1 ? 'show' : 'shows'}` : '', again && 'in the lineup, adds a second set'].filter(Boolean).join(' · ')
            return <ArtistResult key={artist.id} name={artist.artist_name} image={artist.image_url} facts={facts} choose={choose} disabled={busy} onClick={() => chosen(artist)} />
          })}
          {theirs && theirs.length > 0 && <h4>On Spotify</h4>}
          {theirs?.map((artist) => <ArtistResult key={artist.id} name={artist.name} image={artist.image} choose={choose} disabled={busy} onClick={() => void create(artist.name, artist.id)} />)}
          {theirs?.length === 0 && <p className="show-editor-hint">Nothing more on Spotify.</p>}
          {!theirs && <button type="button" disabled={searching || busy} onClick={() => void askSpotify()}><Search aria-hidden="true" /><span>{searching ? 'Searching Spotify…' : `Search Spotify for “${text}”`}</span></button>}
          {note === null && <button type="button" disabled={busy} onClick={() => setNote('')}><UserPlus aria-hidden="true" /><span>{choose} “{text}” without Spotify</span></button>}
        </div>
      )}
      {text && answered && found.failed && <p role="alert" className="text-xs font-medium text-danger">Artists could not be searched. Try again.</p>}
      {note !== null && text && (
        <div className="show-editor-stack">
          <Field label="Note to tell artists apart" description="Optional, for example the city.">
            <Input value={note} maxLength={80} autoFocus onChange={(event) => setNote(event.target.value)} disabled={busy}
              onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); void create(text, null) } }} />
          </Field>
          <div className="show-editor-actions">
            <Button type="button" variant="outline" size="sm" loading={busy} onClick={() => void create(text, null)}>{choose} {text}</Button>
            <Button type="button" variant="ghost" size="sm" disabled={busy} onClick={() => { setNote(null); field.current?.focus() }}>Cancel</Button>
          </div>
        </div>
      )}
      {error && <p role="alert" className="text-xs font-medium text-danger">{error}</p>}
    </div>
  )
}

function ArtistResult({ name, image, facts, choose, disabled, onClick }: { name: string; image: string | null; facts?: string; choose: string; disabled: boolean; onClick: () => void }) {
  return (
    <button type="button" disabled={disabled} onClick={onClick}>
      <ArtistThumb imageUrl={image} />
      <span><span className="sr-only">{choose} </span><strong>{name}</strong>{facts && <small>{facts}</small>}</span>
    </button>
  )
}

export function ArtistThumb({ imageUrl }: { imageUrl: string | null }) {
  if (imageUrl && isTrustedArtworkUrl(imageUrl)) return <Image src={imageUrl} alt="" width={32} height={32} className="show-editor-thumb" />
  return <span className="show-editor-thumb" aria-hidden="true"><Music /></span>
}

/** Dragging only marks where a row would go. The lineup changes once, when it is let go; near an edge of the form a long one scrolls. */
function useRowDrag(list: React.RefObject<HTMLOListElement | null>, onMove: (from: number, to: number) => void) {
  const [drag, setDrag] = useState<{ from: number; to: number } | null>(null)
  const pointer = useRef<{ y: number; scroller: HTMLElement | null; timer: number } | null>(null)

  const over = () => {
    const state = pointer.current
    if (!state || !list.current) return
    const rows = [...list.current.children]
    const under = rows.findIndex((element) => state.y < element.getBoundingClientRect().bottom)
    const to = under === -1 ? rows.length - 1 : under
    setDrag((now) => (now && now.to !== to ? { ...now, to } : now))
  }
  const stop = () => {
    if (pointer.current) window.clearInterval(pointer.current.timer)
    pointer.current = null
    setDrag(null)
  }
  useEffect(() => () => { if (pointer.current) window.clearInterval(pointer.current.timer) }, [])

  const handle = (index: number) => ({
    onPointerDown: (event: PointerEvent<HTMLElement>) => {
      if (event.button !== 0 || event.currentTarget.dataset.off !== undefined) return
      event.preventDefault()
      event.currentTarget.setPointerCapture?.(event.pointerId)
      let scroller = list.current?.parentElement ?? null
      while (scroller && !/auto|scroll/.test(getComputedStyle(scroller).overflowY)) scroller = scroller.parentElement
      const timer = window.setInterval(() => {
        const state = pointer.current
        if (!state?.scroller) return
        const box = state.scroller.getBoundingClientRect()
        const step = state.y < box.top + 56 ? -12 : state.y > box.bottom - 56 ? 12 : 0
        if (step) { state.scroller.scrollTop += step; over() }
      }, 30)
      pointer.current = { y: event.clientY, scroller, timer }
      setDrag({ from: index, to: index })
    },
    onPointerMove: (event: PointerEvent<HTMLElement>) => { if (pointer.current) { pointer.current.y = event.clientY; over() } },
    onPointerUp: () => { const done = drag; stop(); if (done) onMove(done.from, done.to) },
    onPointerCancel: stop,
  })
  return { drag, handle }
}
