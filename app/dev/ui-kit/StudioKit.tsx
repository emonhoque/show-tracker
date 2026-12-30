'use client'

import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { CardEditor } from '@/components/journal/editor/CardEditor'
import { CardPage } from '@/components/journal/CardPage'
import { loadLettering } from '@/components/journal/fonts'
import { JournalHostProvider, type JournalHost, type Place as JournalPlace } from '@/components/journal/JournalHost'
import { NewCard } from '@/components/journal/NewCard'
import { FestivalPage } from '@/components/studio/FestivalEditor'
import { StubPage } from '@/components/studio/StubPage'
import { StudioFront } from '@/components/studio/StudioFront'
import { StudioHostProvider, type Place, type Shown, type StudioHost } from '@/components/studio/StudioHost'
import { TicketPage } from '@/components/studio/TicketPage'
import { ToastProvider } from '@/components/ui/toast'
import type { CardFacts } from '@/lib/journal/document'
import { canvasOf, penOf } from '@/lib/journal/draw/canvas'
import { StudioError, type Creation, type StudioApi, type StudioProblem, type StubShow } from '@/lib/studio/client'
import { tornFrom } from '@/lib/studio/draw/stub'
import { splitDays } from '@/lib/studio/festival'
import { StudioStore } from '@/lib/studio/store'
import { posterOf as loadPoster } from '@/lib/studio/requests'
import { firstStub, visitsOf } from '@/lib/studio/stub'
import { apiOf, build, MEMBER, placeOfHref as journalPlace, show, SHOWS, type Kit } from './JournalKit'
import { PosterGallery, TicketGallery } from './StudioGalleries'
import { NAMES, sampleFestival, StudioSheet, withSets } from './StudioSheet'

/*
 * Studio with a server that lives in this page's memory, beside the Journal's (JournalKit). Every name and picture is made up and nothing leaves the
 * browser. `?made=0` begins with nothing, `?journal=0` is a member without the Journal, `?at=` opens a page (stubs, festivals, journal, ticket, stub,
 * festival, new), `?sheet=stubs|posters` shows every design, `?sheet=tickets|gallery` with every color and case, `?many=600` adds that many torn stubs. `window.studioKit.fail` makes the next requests of a kind fail.
 */

/** Older nights, so that venues and artists come back. The Journal of the kit does not know them. */
const OLDER: CardFacts[] = [
  show('Night Bureau', '2023-03-18', 'Paper Hall', 'Example City', 'EXC', 3, 'Night Bureau'),
  show('Static Bloom & Kestrel', '2022-10-07', 'Lorem Room', 'Testville', 'TST', 2, 'Static Bloom', 'Kestrel'),
  show('Glasshouse Festival 2022', '2022-08-20', 'Sample Fields', 'Example Bay', 'EXB', 7, 'Marlow Vale', 'Kestrel', 'Orchid Machine', 'Second Sun'),
  show('Fen', '2022-02-12', 'Paper Hall', 'Example City', 'EXC', 3, 'Fen', 'Umber'),
  show('Marlow Vale', '2021-11-27', 'Paper Hall', 'Example City', 'EXC', 3, 'Marlow Vale'),
  // Every name as long as names get.
  show('The Odd Weather with a Rather Long Tour Name and Friends', '2024-09-14', 'The Sample Amphitheater at Example Park', 'North Testville, Massachusetts', 'TST', 5, 'The Odd Weather', 'Marlow Vale', 'Glasswing Choir', 'Umber', 'The Lantern Thieves', 'Sable & Finch', 'Nightjar Social'),
]
const POSTERS = [2, 5, 8]
const TORN = [1, 2, 4, 6, 7, 8, 11, 12]

type Kind = 'studio' | 'keep' | 'remove' | 'artists'
interface StudioKitState { fail: { kind: Kind; code: StudioProblem; times: number; /** Carried out, only the answer is lost. */ after?: boolean }[]; calls: string[]; kept: Map<string, Creation & { lastSave?: string }> }
declare global { interface Window { studioKit?: StudioKitState } }

function shows(): StubShow[] {
  const all = [...SHOWS, ...OLDER], idOf = (i: number) => `show-${i}`
  const visits = visitsOf(all.map(({ day, venue, artists }, i) => ({ showId: idOf(i), day, startsAt: day, venue, artists: artists.map((name) => ({ key: name, name })) })))
  return all.map((facts, i) => ({ showId: idOf(i), facts: { ...facts, ...visits.get(idOf(i))! }, posterUrl: POSTERS.includes(i) ? posterOf(i) : null }))
}
/** A tour poster, painted. */
function posterOf(n: number): string {
  const canvas = canvasOf(400, 560), x = penOf(canvas), hue = (n * 71 + 190) % 360, sky = x.createLinearGradient(0, 0, 0, 560)
  sky.addColorStop(0, `hsl(${hue} 70% 22%)`); sky.addColorStop(1, `hsl(${(hue + 70) % 360} 80% 58%)`)
  x.fillStyle = sky; x.fillRect(0, 0, 400, 560)
  for (let i = 0; i < 7; i++) { x.fillStyle = `hsl(${(hue + i * 24) % 360} 85% ${45 + i * 5}% / 0.55)`; x.beginPath(); x.arc(200 + Math.cos(i * 1.9 + n) * 120, 300 + Math.sin(i * 1.3 + n) * 150, 110 - i * 11, 0, 7); x.fill() }
  return canvas.toDataURL('image/jpeg', 0.85)
}

async function start(made: boolean, many: number): Promise<{ api: StudioApi; state: StudioKitState }> {
  const state: StudioKitState = { fail: [], calls: [], kept: new Map() }, all = shows()
  if (made) {
    for (const i of TORN) { const { showId, facts, posterUrl } = all[i], poster = posterUrl ? await loadPoster(posterUrl) : null; state.kept.set(`stub-${i}`, { kind: 'stub', id: `stub-${i}`, revision: 1, createdAt: `${facts.day}T23:00:00Z`, showId, facts, posterUrl, document: tornFrom({ document: { ...firstStub(facts, Boolean(posterUrl)), note: i === 2 ? 'Left of the sound desk' : i === 7 ? 'Row C, seat 12' : '' }, facts, poster }) }) }
    const festivals = [['2026-10-02', withSets(sampleFestival('The Long Weekend', 32, 3, { design: 'dusk' }))], ['2025-06-14', sampleFestival('Small Hours', 9, 1, { design: 'tide', color: 2 })], ['2024-05-02', splitDays(sampleFestival('Everybody I Ever Loved', 60, 1, { design: 'print', color: 2, order: 'az' }), 2)]] as const
    festivals.forEach(([day, document], i) => state.kept.set(`festival-${i}`, { kind: 'festival', id: `festival-${i}`, revision: 1, createdAt: `${day}T12:00:00Z`, document }))
  }
  for (let i = 0; i < many; i++) {
    const { facts } = all[i % all.length], day = new Date(Date.UTC(2021, 9, 1) - i * 3 * 86_400_000).toISOString().slice(0, 10), then = { ...facts, day }
    state.kept.set(`many-${i}`, { kind: 'stub', id: `many-${i}`, revision: 1, createdAt: `${day}T23:00:00Z`, showId: null, facts: then, posterUrl: null, document: tornFrom({ document: { ...firstStub(then, false), color: i % 4 }, facts: then, poster: null }) })
  }
  const ask = async <T,>(kind: Kind, work: () => T, ms = 90): Promise<T> => {
    state.calls.push(kind)
    await new Promise((resolve) => setTimeout(resolve, ms))
    const fail = state.fail.find((one) => one.kind === kind && one.times > 0)
    if (fail) fail.times--
    if (fail && !fail.after) throw new StudioError(fail.code)
    const answer = work()
    if (fail) throw new StudioError(fail.code)
    return answer
  }
  const out = <K extends Creation['kind']>(kind: K) => [...state.kept.values()].filter((one): one is Extract<Creation, { kind: K }> => one.kind === kind).map((one) => { const copy = structuredClone(one) as Extract<Creation, { kind: K }> & { lastSave?: string }; delete copy.lastSave; return copy })
  return {
    state,
    api: {
      studio: () => ask('studio', () => ({ shows: all, stubs: out('stub').sort((a, b) => b.facts.day.localeCompare(a.facts.day)), festivals: out('festival').sort((a, b) => b.createdAt.localeCompare(a.createdAt)), wanted: ['Velvet Harbor', 'Midnight Ferry', 'Lumen Drift'].map((name) => ({ name })) })),
      keep: (request) => ask('keep', () => {
        const { id, saveId, baseRevision } = request, here = state.kept.get(id)
        if (here?.lastSave === saveId) return { revision: here.revision }
        if ((here?.revision ?? 0) !== baseRevision) throw new StudioError('revision', { revision: here?.revision, lastSave: here?.lastSave })
        const revision = baseRevision + 1, createdAt = here?.createdAt ?? new Date().toISOString()
        if (request.kind === 'festival') state.kept.set(id, { kind: 'festival', id, revision, createdAt, document: structuredClone(request.document), lastSave: saveId })
        else {
          const from = here?.kind === 'stub' ? here : all.find(({ showId }) => showId === request.showId)!
          if ([...state.kept.values()].some((one) => one.kind === 'stub' && one.showId === request.showId && one.id !== id)) throw new StudioError('exists')
          state.kept.set(id, { kind: 'stub', id, revision, createdAt, showId: request.showId, facts: from.facts, posterUrl: from.posterUrl, document: here?.kind === 'stub' ? { ...here.document, note: request.document.note } : structuredClone(request.document), lastSave: saveId })
          return { revision, stub: { facts: from.facts, posterUrl: from.posterUrl } }
        }
        return { revision }
      }, 220),
      remove: (id) => ask('remove', () => { if (!state.kept.delete(id)) throw new StudioError('not_found') }),
      artists: (query) => ask('artists', () => NAMES.filter((name) => name.toLowerCase().includes(query.toLowerCase())).slice(0, 8).map((name, i) => ({ name, spotify: `kit${i}` })), 180),
    },
  }
}

type Anywhere = { in: 'studio'; place: Place } | { in: 'journal'; place: JournalPlace }
const studioPlace = (href: string): Place | null => {
  const url = new URL(href, 'https://kit.invalid'), [, profile, studio, kind, id] = url.pathname.split('/')
  if (profile !== 'profile' || studio !== 'studio') return null
  if (kind === 'stubs' && id) return id === 'new' ? { at: 'ticket', showId: url.searchParams.get('show')! } : { at: 'stub', id }
  if (kind === 'festivals' && id) return { at: 'festival', id: id === 'new' ? undefined : id }
  return { at: 'studio', shown: (url.searchParams.get('show') as Shown) ?? 'all' }
}

function Pages({ journal, cards: withCards, api, first }: { journal: Kit; cards: boolean; api: StudioApi; first: Anywhere }) {
  // Each visit to the page of a new festival is a new festival.
  const [here, setHere] = useState({ ...first, visit: 0 }), [journalApi] = useState(() => apiOf(journal)), [store] = useState(() => new StudioStore(api))
  const { studio, cards } = useMemo(() => {
    const to = (next: Anywhere) => { window.scrollTo(0, 0); setHere(({ visit }) => ({ ...next, visit: visit + 1 })) }
    return {
      studio: { store, journal: withCards, stubs: true, festivals: true, go: (place) => to({ in: 'studio', place }), named: () => {} } satisfies StudioHost,
      cards: { member: MEMBER, api: journalApi, go: (place) => to(place.at === 'journal' ? { in: 'studio', place: { at: 'studio', shown: 'journal' } } : { in: 'journal', place }) } satisfies JournalHost,
    }
  }, [journalApi, store, withCards])
  let page: ReactNode
  if (here.in === 'journal') {
    const { place } = here
    page = place.at === 'new' ? <NewCard key={place.showId} showId={place.showId} /> : place.at === 'card' ? <CardPage key={place.id} cardId={place.id} /> : place.at === 'edit' ? <CardEditor key={place.id} cardId={place.id} /> : <p>The page of a show</p>
  } else {
    const { place } = here
    page = place.at === 'studio' ? <StudioFront shown={place.shown} onShow={(shown) => studio.go({ at: 'studio', shown })} /> : place.at === 'ticket' ? <TicketPage showId={place.showId} /> : place.at === 'stub' ? <StubPage id={place.id} /> : place.at === 'festival' ? <FestivalPage key={place.id ?? here.visit} id={place.id} /> : <p>The page of {place.showId}</p>
  }
  return (
    <JournalHostProvider value={cards}><StudioHostProvider value={studio}>
      <div className="app-shell" data-place={here.place.at} onClickCapture={(event) => {
        const link = (event.target as HTMLElement).closest('a')
        if (!link) return
        const next = studioPlace(link.getAttribute('href')!), card = next ? null : journalPlace(link.getAttribute('href')!)
        if (next || card) { event.preventDefault(); if (next) studio.go(next); else cards.go(card!) }
      }}><ToastProvider>{page}</ToastProvider></div>
    </StudioHostProvider></JournalHostProvider>
  )
}

export function StudioKit() {
  const [ready, setReady] = useState<{ journal: Kit; cards: boolean; api: StudioApi; first: Anywhere } | string | null>(null)
  useEffect(() => {
    let left = false
    const query = new URLSearchParams(window.location.search), sheet = query.get('sheet'), at = query.get('at'), made = query.get('made') !== '0'
    void (sheet ? Promise.resolve(null) : Promise.all([build(made), start(made, Number(query.get('many') ?? 0)), loadLettering(NAMES.join(''))])).then((built) => {
      if (left) return
      if (!built) { setReady(sheet); return }
      const [journal, { api, state }] = built
      window.journalKit = journal
      window.studioKit = state
      const place: Place = at === 'ticket' ? { at, showId: query.get('show') ?? 'show-0' } : at === 'stub' ? { at, id: query.get('id') ?? 'stub-2' } : at === 'festival' ? { at, id: query.get('id') ?? 'festival-0' } : at === 'new' ? { at: 'festival' } : { at: 'studio', shown: (at as Shown) ?? 'all' }
      setReady({ journal, cards: query.get('journal') !== '0', api, first: { in: 'studio', place } })
    })
    return () => { left = true }
  }, [])
  return ready === null ? <p className="m-4">Painting the cards</p> : ready === 'gallery' ? <PosterGallery /> : ready === 'tickets' ? <TicketGallery poster={posterOf(2)} /> : typeof ready === 'string' ? <StudioSheet of={ready} /> : <Pages {...ready} />
}
