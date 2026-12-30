'use client'

// Choosing the Top Picks (FT-0389), mobile first: one category at a time, its three places on top in the member's own order, and everything they may
// choose from below, as pictures. A pick is dragged or moved to another place, removed, or makes room for a fourth; nothing is ever ordered or
// chosen automatically. A choice that is hidden from others now stays in its place with the reason until the member removes it. Concerts, sets and
// festivals come from the member's history, where "Help me choose" (Showdown, FT-0394, DEC-929) compares two at a time in the same dialog. Artists, songs
// and albums are any music (DEC-1048): what the application has is searched, and a pasted Spotify link names anything else. The server
// checks every pick again when it is saved.

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ArrowLeft, ArrowRight, X } from 'lucide-react'
import { pickLine } from '@/components/member/HallOfFame'
import { PickArt, shapeOf } from '@/components/member/PickArt'
import { useMusicSearch } from '@/components/member/use-music-search'
import { useAvailable } from '@/components/features/FeatureVisibility'
import { Showdown } from '@/components/showdown/Showdown'
import { useShowdown } from '@/components/showdown/use-showdown'
import { Button, IconButton } from '@/components/ui/button'
import { DiscardConfirmDialog } from '@/components/ui/confirm-dialog'
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { SearchField } from '@/components/ui/search-field'
import { SegmentedControl } from '@/components/ui/segmented-control'
import { Spinner } from '@/components/ui/spinner'
import { ErrorState } from '@/components/ui/state-panel'
import {
  HALL_CATEGORIES, HALL_CATEGORY_LABELS, HALL_OF_FAME_LIMIT, hallTitle, HIDDEN_NOTES, isMusicCategory, matchesHallSearch, moveEntry, musicKey, picksOf, shownOf,
  type HallCategory, type HallDraft, type HallEntry, type HallHidden, type HallOfFame, type LiveCategory,
} from '@/lib/hall-of-fame'
import { failureText } from '@/lib/failure-text'
import type { MusicResults, SongSource } from '@/lib/music-picks.server'
import type { Tracklist } from '@/lib/release-tracks'

/** Candidates drawn at once; the search finds anything older. */
const PAGE = 30
/** Help me choose is offered from this many experiences: with fewer, a round of ten asks the same pairs again. */
const SHOWDOWN_FROM = 6

interface EditorData { stored: Record<string, unknown>; draft: HallDraft; candidates: HallOfFame; releases: Record<'songs' | 'albums', MusicResults> }

const SEARCH: Record<HallCategory, { label: string; hint: string }> = {
  concerts: { label: 'Search shows, venues or places', hint: 'Search' },
  sets: { label: 'Search artists, labels or shows', hint: 'Search' },
  festivals: { label: 'Search festivals', hint: 'Search' },
  artists: { label: 'Search artists, or paste a Spotify link', hint: 'Search or paste a Spotify link' },
  songs: { label: 'Search songs, releases or artists, or paste a Spotify link', hint: 'Search or paste a Spotify link' },
  albums: { label: 'Search albums or artists, or paste a Spotify link', hint: 'Search or paste a Spotify link' },
}
const NONE: Record<LiveCategory, string> = { concerts: 'No past shows in your history yet.', sets: 'No sets in your history yet.', festivals: 'No festival days in your history yet.' }

async function readEditor(signal?: AbortSignal): Promise<EditorData> {
  const response = await fetch('/api/profile/hall-of-fame', { cache: 'no-store', signal })
  if (!response.ok) throw new Error('Your Top Picks could not be loaded.')
  return await response.json() as EditorData
}

export function HallOfFameEditor({ start = 'concerts', onClose, onSaved }: { start?: HallCategory; onClose: () => void; onSaved: (hall: HallOfFame) => void }) {
  const [data, setData] = useState<EditorData | null>(null)
  const [draft, setDraft] = useState<HallDraft | null>(null)
  const [failed, setFailed] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const [category, setCategory] = useState<HallCategory>(start)
  const [query, setQuery] = useState('')
  const [shown, setShown] = useState(PAGE)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [discardOpen, setDiscardOpen] = useState(false)
  const [comparing, setComparing] = useState(false)
  /** The place whose tools are shown, and a fourth choice that asks which of the three makes room. */
  const [selected, setSelected] = useState<string | null>(null)
  const [incoming, setIncoming] = useState<HallEntry | null>(null)
  /** The release whose songs are listed. */
  const [release, setRelease] = useState<SongSource | null>(null)
  const places = useRef<HTMLElement>(null)
  const showdown = useShowdown()
  const helps = useAvailable('help_me_choose')
  const helpButton = useRef<HTMLButtonElement>(null)

  /** Shows what was read. With `edited`, what the member had chosen stays, as far as it can still be chosen; music needs no history. */
  const show = useCallback((body: EditorData, edited?: HallDraft) => {
    const still = (key: HallCategory) => new Set<string>([...body.candidates[key], ...body.draft[key]].map((entry) => entry.key))
    setData(body)
    setDraft(edited ? Object.fromEntries(HALL_CATEGORIES.map((key) => [key, edited[key].filter((entry) => isMusicCategory(key) || still(key).has(entry.key))])) as HallDraft : body.draft)
  }, [])
  useEffect(() => {
    const abort = new AbortController()
    readEditor(abort.signal).then((body) => show(body), () => { if (!abort.signal.aborted) setFailed(true) })
    return () => abort.abort()
  }, [attempt, show])

  const picks = useMemo(() => (draft ? draft[category] : []), [draft, category])
  const chosen = useMemo(() => new Set(picks.map((entry) => entry.key)), [picks])
  const music = isMusicCategory(category) ? category : null
  const found = useMusicSearch(music, query)
  /** What is offered below: the member's history, or the music found, before anything is typed from artists they have seen. */
  const offered = useMemo<MusicResults | { entries: HallEntry[]; releases: SongSource[] }>(() => {
    if (!data) return { entries: [], releases: [] }
    if (!music) return { entries: data.candidates[category].filter((entry) => matchesHallSearch(entry, query)), releases: [] }
    if (found) return found.results ?? { entries: [], releases: [] }
    return music === 'artists' ? { entries: data.candidates.artists, releases: [] } : data.releases[music]
  }, [data, music, category, query, found])
  const matches = useMemo(() => offered.entries.filter((entry) => !chosen.has(entry.key)), [offered, chosen])
  const full = picks.length >= HALL_OF_FAME_LIMIT
  const changed = Boolean(data && draft) && JSON.stringify(picksOf(draft!)) !== JSON.stringify(picksOf(data!.draft))

  const change = (next: HallDraft[HallCategory]) => { setError(''); setDraft((current) => (current ? { ...current, [category]: next } : current)) }
  const add = (entry: HallEntry) => {
    if (chosen.has(entry.key)) return
    if (full) { setIncoming(entry); setSelected(null); places.current?.scrollIntoView({ block: 'nearest' }) } else change([...picks, entry])
  }
  const go = (next: HallCategory) => { setCategory(next); setQuery(''); setShown(PAGE); setSelected(null); setIncoming(null); setRelease(null) }
  /** Keeps the keyboard where the member was when the button they pressed is gone or cannot be pressed any more. */
  const focusPlace = (index: number) => requestAnimationFrame(() => {
    const active = document.activeElement as HTMLButtonElement | null
    if (active && active !== document.body && !active.disabled) return
    const buttons = [...places.current?.querySelectorAll<HTMLElement>('button.ed-slot') ?? []]
    ;(buttons[Math.min(index, buttons.length - 1)] ?? places.current)?.focus({ preventScroll: true })
  })
  const at = picks.findIndex((entry) => entry.key === selected)
  const move = (from: number, to: number) => { change(moveEntry(picks, from, to)); focusPlace(to) }
  const press = (index: number) => {
    if (!incoming) { setSelected(at === index ? null : picks[index].key); return }
    change(picks.map((entry, place) => (place === index ? incoming : entry)))
    setIncoming(null)
  }

  const back = () => {
    setComparing(false)
    requestAnimationFrame(() => helpButton.current?.focus({ preventScroll: true }))
  }
  const requestClose = () => {
    if (saving) return
    if (comparing) back()
    else if (changed) setDiscardOpen(true)
    else onClose()
  }
  const compare = () => {
    if (!showdown.states) void showdown.load()
    setComparing(true)
  }

  const save = async () => {
    if (!draft || !data) return
    setError('')
    setSaving(true)
    try {
      const response = await fetch('/api/profile/hall-of-fame', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ choices: picksOf(draft), stored: data.stored }) })
      const body = await response.json().catch(() => ({})) as { error?: string; reason?: string }
      // Something changed meanwhile: the member looks again at how it is now. Only their list changed elsewhere replaces what they chose here.
      if (response.status === 409) show(await readEditor(), body.reason === 'history' ? draft : undefined)
      if (!response.ok) throw new Error(body.error || 'Your Top Picks could not be saved.')
      onSaved(shownOf(draft))
    } catch (caught) {
      setError(failureText(caught, 'Your Top Picks could not be saved.'))
    } finally {
      setSaving(false)
    }
  }

  const { title, one } = HALL_CATEGORY_LABELS[category]
  const live = music ? null : category as LiveCategory
  const candidates = live ? data?.candidates[live] ?? [] : []
  const none = Boolean(draft) && HALL_CATEGORIES.every((key) => draft![key].length === 0)
  return (
    <>
      <Dialog open onOpenChange={(open) => { if (!open) requestClose() }}>
        <DialogContent size="picker" busy={saving} className="fame-editor">
          <DialogHeader>
            <DialogTitle>{comparing ? 'Help me choose' : 'Top Picks'}</DialogTitle>
            <DialogDescription className={comparing || none ? undefined : 'sr-only'}>{comparing ? `${title} from shows you went to, two at a time.` : 'Up to three of each, in your order. Other members see them on your profile.'}</DialogDescription>
          </DialogHeader>
          <DialogBody>
            {failed ? (
              <ErrorState title="Could not load your Top Picks" onRetry={() => { setFailed(false); setAttempt((value) => value + 1) }} />
            ) : !data || !draft ? (
              <div className="member-dialog-wait"><Spinner label="Loading" /></div>
            ) : comparing && live ? (
              showdown.states ? (
                <Showdown category={live} entries={candidates} state={showdown.states[live]} onState={(next) => showdown.change(live, next)} failed={showdown.problem === 'save'}
                  chosen={chosen} full={full} onAdd={add} />
              ) : showdown.problem === 'load' ? <ErrorState title="Could not load your earlier answers" onRetry={() => void showdown.load()} />
                : <div className="member-dialog-wait"><Spinner label="Loading" /></div>
            ) : (
              <div className="fame-editor-body">
                <SegmentedControl label="Category" value={category} onValueChange={go}
                  options={HALL_CATEGORIES.map((key) => ({ value: key, label: `${HALL_CATEGORY_LABELS[key].title} ${draft[key].length}/${HALL_OF_FAME_LIMIT}` }))} />
                <section ref={places} tabIndex={-1} className="ed-slots" aria-label={`Your favorite ${title.toLowerCase()}`} data-asking={incoming ? '' : undefined}>
                  <Places picks={picks} category={category} pressed={at} asking={Boolean(incoming)} onPress={press} onMove={move} />
                  {incoming ? (
                    <p className="ed-bar" role="status">
                      <span><b>{hallTitle(incoming)}</b> instead of which one?</span>
                      <Button type="button" variant="link" onClick={() => setIncoming(null)}>Keep mine</Button>
                    </p>
                  ) : at >= 0 ? (
                    <div className="ed-bar">
                      <span>{picks[at].kind === 'hidden' ? <><b>{label(picks[at])}</b> {HIDDEN_NOTES[(picks[at] as HallHidden).reason]} Only you see it here.</> : <b>{label(picks[at])}</b>}</span>
                      <span className="ed-bar-tools">
                        <IconButton label="Move earlier" disabled={at === 0} onClick={() => move(at, at - 1)}><ArrowLeft aria-hidden="true" /></IconButton>
                        <IconButton label="Move later" disabled={at === picks.length - 1} onClick={() => move(at, at + 1)}><ArrowRight aria-hidden="true" /></IconButton>
                        <IconButton label="Remove" onClick={() => { change(picks.filter((_, place) => place !== at)); setSelected(null); focusPlace(at) }}><X aria-hidden="true" /></IconButton>
                      </span>
                    </div>
                  ) : <p className="ed-bar member-quiet"><span>{picks.length === 0 ? 'Tap up to three below.' : picks.length > 1 ? 'Drag to change the order, or tap one.' : 'Tap it to remove it.'}</span></p>}
                </section>
                <section aria-label={live ? `Choose from your ${title.toLowerCase()}` : `Find ${one === 'artist' || one === 'album' ? 'an' : 'a'} ${one}`} className="ed-choose">
                  {release ? <Songs release={release} chosen={chosen} onBack={() => setRelease(null)} onAdd={add} /> : (
                    <>
                      <div className="ed-find">
                        <SearchField label={SEARCH[category].label} placeholder={SEARCH[category].hint} value={query} onValueChange={(value) => { setQuery(value); setShown(PAGE) }} />
                        {helps && candidates.length >= SHOWDOWN_FROM && <Button ref={helpButton} type="button" variant="outline" onClick={compare}>Help me choose</Button>}
                      </div>
                      <div className="ed-list" aria-busy={found?.waiting || undefined}>
                        {found?.waiting ? <div className="member-dialog-wait"><Spinner label="Searching" /></div>
                          : found?.error ? <p className="member-quiet" role="alert">{found.error}</p>
                          : matches.length === 0 && offered.releases.length === 0 ? (
                            <p className="member-quiet" role={query ? 'status' : undefined}>
                              {offered.entries.length > 0 ? (query ? 'You have chosen it already.' : 'Everything here is already chosen.')
                                : query.trim() ? (music ? 'Nothing here by that name. Paste its Spotify link instead.' : 'Nothing matches that search.')
                                : live ? NONE[live] : 'Search by name, or paste a link from Spotify.'}
                            </p>
                          ) : (
                            <>
                              {music && !found && music !== 'songs' && <h3 className="ed-head">{music === 'artists' ? 'Artists you have seen' : 'From artists you have seen'}</h3>}
                              {matches.length > 0 && (
                                <ul className="ed-grid">
                                  {matches.slice(0, shown).map((entry) => <li key={entry.key}><Choice entry={entry} category={category} onAdd={() => add(entry)} /></li>)}
                                </ul>
                              )}
                              {matches.length > shown && <Button type="button" variant="outline" className="w-full" onClick={() => setShown((value) => value + PAGE)}>Show more</Button>}
                              {offered.releases.length > 0 && (
                                <>
                                  <h3 className="ed-head">{found ? 'Pick a song from a release' : 'Pick a song from artists you have seen'}</h3>
                                  <ul className="ed-grid">
                                    {offered.releases.map((source) => (
                                      <li key={source.id}>
                                        <button type="button" className="ed-pick" aria-label={`Songs of ${source.name}${source.by ? ` by ${source.by}` : ''}`} onClick={() => setRelease(source)}>
                                          <span className="ed-art" data-round="square"><PickArt entry={{ kind: 'album', key: source.id, pick: { release: source.id }, name: source.name, by: source.by, image: source.image, href: null }} sizes="150px" /></span>
                                          <b>{source.name}</b><span>{source.by}</span>
                                        </button>
                                      </li>
                                    ))}
                                  </ul>
                                </>
                              )}
                            </>
                          )}
                      </div>
                    </>
                  )}
                </section>
              </div>
            )}
          </DialogBody>
          <DialogFooter error={error || undefined}>
            {comparing ? <Button type="button" variant="outline" onClick={back}><ArrowLeft aria-hidden="true" />Back to your list</Button> : (
              <>
                <Button type="button" variant="outline" onClick={requestClose} disabled={saving}>Cancel</Button>
                <Button type="button" onClick={save} disabled={!changed || saving} loading={saving}>{saving ? 'Saving…' : 'Save'}</Button>
              </>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <DiscardConfirmDialog open={discardOpen} unsaved={changed} onOpenChange={setDiscardOpen} subject="list" onDiscard={onClose} />
    </>
  )
}

/** What an entry is called in its place and its button. */
const label = (entry: HallEntry | HallHidden) => (entry.kind === 'hidden' ? entry.text : entry.kind === 'set' ? `${hallTitle(entry)} at ${entry.show.title}` : [hallTitle(entry), 'by' in entry && entry.by ? `by ${entry.by}` : ''].filter(Boolean).join(' '))

/** One of the things to choose from: its picture, name and one line. */
function Choice({ entry, category, onAdd }: { entry: HallEntry; category: HallCategory; onAdd: () => void }) {
  const line = pickLine(entry)
  return (
    <button type="button" className="ed-pick" aria-label={`Add ${label(entry)}${line && (entry.kind === 'concert' || entry.kind === 'festival') ? `, ${line}` : ''}`} onClick={onAdd}>
      <span className="ed-art" data-round={shapeOf(category)}><PickArt entry={entry} sizes="150px" /></span>
      <b>{hallTitle(entry)}</b><span>{line}</span>
    </button>
  )
}

/** This far a finger or the pointer moves before a press is a drag. */
const DRAG_FROM = 8

/** The three places. A pick is pressed for its tools, or dragged to another place; the arrows of the tools do the same without dragging. */
function Places({ picks, category, pressed, asking, onPress, onMove }: { picks: HallDraft[HallCategory]; category: HallCategory; pressed: number; asking: boolean; onPress: (index: number) => void; onMove: (from: number, to: number) => void }) {
  const list = useRef<HTMLOListElement>(null)
  const drag = useRef<{ from: number; x: number; id: number; moving: boolean } | null>(null)
  /** The click that ends a drag is not a press. */
  const dragged = useRef(false)
  const end = (event: React.PointerEvent<HTMLButtonElement>, drop: boolean) => {
    const held = drag.current
    drag.current = null
    if (!held?.moving) return
    const button = event.currentTarget
    const { left, width } = button.getBoundingClientRect()
    button.style.transform = ''
    delete button.dataset.drag
    if (!drop) return
    const middle = left + width / 2
    const distance = [...list.current?.children ?? []].map((place) => { const box = place.getBoundingClientRect(); return Math.abs(box.left + box.width / 2 - middle) })
    const to = Math.min(picks.length - 1, distance.indexOf(Math.min(...distance)))
    if (to !== held.from) onMove(held.from, to)
  }
  return (
    <ol ref={list}>
      {Array.from({ length: HALL_OF_FAME_LIMIT }, (_, index) => {
        const entry = picks[index]
        if (!entry) return <li key={`empty-${index}`}><span className="ed-slot-none" data-round={shapeOf(category)}><span aria-hidden="true">{index + 1}</span><span className="sr-only">Nothing chosen</span></span></li>
        return (
          <li key={entry.key}>
            <button type="button" className="ed-slot" aria-pressed={asking ? undefined : pressed === index} data-hidden={entry.kind === 'hidden' ? '' : undefined}
              aria-label={`${index + 1}: ${label(entry)}${asking ? '. Replace this one' : entry.kind === 'hidden' ? ', hidden for now' : ''}`}
              onClick={() => { if (dragged.current) dragged.current = false; else onPress(index) }}
              onPointerDown={(event) => { dragged.current = false; if (!asking && event.button === 0 && picks.length > 1) drag.current = { from: index, x: event.clientX, id: event.pointerId, moving: false } }}
              onPointerMove={(event) => {
                const held = drag.current
                if (!held || held.id !== event.pointerId) return
                const by = event.clientX - held.x
                if (!held.moving) {
                  if (Math.abs(by) < DRAG_FROM) return
                  held.moving = dragged.current = true
                  event.currentTarget.setPointerCapture?.(event.pointerId)
                  event.currentTarget.dataset.drag = ''
                }
                event.currentTarget.style.transform = `translateX(${by}px) scale(1.05)`
              }}
              onPointerUp={(event) => end(event, true)} onPointerCancel={(event) => end(event, false)}>
              <span className="ed-art" data-round={shapeOf(category)}><PickArt entry={entry} sizes="110px" /></span>
              <span className="ed-slot-n" aria-hidden="true">{index + 1}</span>
            </button>
          </li>
        )
      })}
    </ol>
  )
}

/** The songs of one release, read from Spotify when it is opened. */
function Songs({ release, chosen, onBack, onAdd }: { release: SongSource; chosen: ReadonlySet<string>; onBack: () => void; onAdd: (entry: HallEntry) => void }) {
  const [tracks, setTracks] = useState<Tracklist['tracks'] | null>(null)
  const [error, setError] = useState('')
  const [attempt, setAttempt] = useState(0)
  const back = useRef<HTMLButtonElement>(null)
  useEffect(() => { back.current?.focus({ preventScroll: true }) }, [])
  useEffect(() => {
    const abort = new AbortController()
    fetch(`/api/releases/${release.id}/tracks`, { signal: abort.signal }).then(async (response) => {
      const body = await response.json().catch(() => ({})) as Partial<Tracklist> & { error?: string }
      if (!response.ok) throw new Error(body.error || 'The songs could not be loaded.')
      setTracks((body.tracks ?? []).filter((track) => /^[A-Za-z0-9]{22}$/.test(track.id)))
    }).catch((caught) => { if (!abort.signal.aborted) setError(failureText(caught, 'The songs could not be loaded.')) })
    return () => abort.abort()
  }, [release.id, attempt])
  return (
    <>
      <div className="ed-release">
        <IconButton ref={back} label="Back to the search" onClick={onBack}><ArrowLeft aria-hidden="true" /></IconButton>
        <span><b>{release.name}</b>{release.by && <><br />{release.by}</>}</span>
      </div>
      {error ? <ErrorState title={error} onRetry={() => { setError(''); setAttempt((value) => value + 1) }} />
        : !tracks ? <div className="member-dialog-wait"><Spinner label="Loading the songs" /></div>
        : tracks.length === 0 ? <p className="member-quiet">Spotify lists no songs for it.</p> : (
          <ul className="ed-tracks">
            {tracks.map((track) => {
              const by = track.artists.join(', ') || release.by, key = musicKey('song', track.id)
              return (
                <li key={track.id}>
                  <button type="button" disabled={chosen.has(key)} aria-label={`${chosen.has(key) ? 'Chosen: ' : 'Add '}${track.name}${by ? ` by ${by}` : ''}`}
                    onClick={() => onAdd({ kind: 'song', key, pick: { spotify: track.id }, name: track.name, by, image: release.image, href: track.spotifyUrl })}>
                    <span>{track.name}</span>{by && <span>{by}</span>}
                  </button>
                </li>
              )
            })}
          </ul>
        )}
    </>
  )
}
