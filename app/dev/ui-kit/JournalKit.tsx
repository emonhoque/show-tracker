'use client'

import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { CardEditor } from '@/components/journal/editor/CardEditor'
import { CardPage } from '@/components/journal/CardPage'
import { loadLettering } from '@/components/journal/fonts'
import { Gallery } from '@/components/journal/Gallery'
import { JournalHostProvider, type JournalHost, type Place } from '@/components/journal/JournalHost'
import { NewCard } from '@/components/journal/NewCard'
import { ProfileShell } from '@/components/ProfileShell'
import { ToastProvider } from '@/components/ui/toast'
import { canvasFile } from '@/lib/artwork/canvas'
import { JournalError, type CardShow, type ErrorCode, type Journal, type JournalApi, type JournalCard, type SaveResult } from '@/lib/journal/client'
import type { CardFacts, CardLayout } from '@/lib/journal/document'
import { canvasOf, penOf, type Picture } from '@/lib/journal/draw/canvas'
import { drawPicture } from '@/lib/journal/draw/card'
import { startCard, designOf } from '@/lib/journal/draw/designs'
import { loadStamp } from '@/lib/journal/draw/stamp'
import { readImageInfo } from '@/lib/image-file'

/*
 * The Journal with a server that lives in this page's memory: every show, venue and picture is made up, and nothing leaves the browser. Drafts are
 * kept on the device as in the application. `?cards=0` begins without cards, `?at=new|card|edit` opens a page. `window.journalKit.fail` makes the
 * next requests of a kind fail, for the checks in a browser.
 */

export const MEMBER = 'kit-member'
export const show = (showName: string, day: string, venue: string, city: string, code: string, stamp: number, ...artists: string[]): CardFacts => ({ showName, day, venue, city, code, stamp, artists })
export const SHOWS: CardFacts[] = [
  show('Night Bureau', '2026-12-04', 'Paper Hall', 'Example City', 'EXC', 3, 'Night Bureau', 'Slow Lift'),
  show('Glasshouse Festival 2026', '2026-08-22', 'Sample Fields', 'Example Bay', 'EXB', 7, 'Marlow Vale', 'Juno Arcade', 'The Odd Weather', 'Fen', 'Second Sun', 'Low Tide Club'),
  show('Juno Arcade', '2026-05-09', 'The Placeholder', 'Example City', 'EXC', 1, 'Juno Arcade'),
  show('The Odd Weather with a Rather Long Tour Name', '2025-11-15', 'Sample Arena', 'Testville', 'TST', 5, 'The Odd Weather'),
  show('Fen', '2025-04-02', 'Lorem Room', 'Testville', 'TST', 2, 'Fen'),
  show('Second Sun', '2024-09-19', 'Ipsum Ballroom', 'Example Bay', 'EXB', 4, 'Second Sun', 'Fen'),
  show('Low Tide Club', '2024-02-10', 'Paper Hall', 'Example City', 'EXC', 3, 'Low Tide Club'),
  show('Marlow Vale', '2023-07-01', 'Sample Fields', 'Example Bay', 'EXB', 7, 'Marlow Vale'),
]
/** Which cards there are at first: number of the show, design, number of photos, set of colours, words. */
const CARDS = [[1, 'tiles', 4, 0], [2, 'cover', 1, 2], [4, 'story', 1, 2, 'Forty people in a room for thirty. Fen forgot the second verse, laughed, and let us sing it.'], [5, 'overprint', 1, 2], [6, 'glow', 0, 1, 'Rain outside, summer inside.'], [7, 'postcard', 2, 1]] as const

/** A stage with light and heads, painted: number n. */
function scene(n: number, w: number, h: number): HTMLCanvasElement {
  const canvas = canvasOf(w, h), x = penOf(canvas), hue = (n * 67 + 20) % 360, sky = x.createLinearGradient(0, 0, w, h)
  sky.addColorStop(0, `hsl(${hue} 60% 12%)`); sky.addColorStop(1, `hsl(${(hue + 60) % 360} 70% 28%)`)
  x.fillStyle = sky; x.fillRect(0, 0, w, h)
  for (let i = 0; i < 5; i++) {
    const from = w * (0.1 + 0.2 * i), light = x.createLinearGradient(from, 0, from, h * 0.8)
    light.addColorStop(0, `hsl(${(hue + 30 * i) % 360} 95% 70% / 0.75)`); light.addColorStop(1, 'transparent')
    x.fillStyle = light; x.beginPath(); x.moveTo(from, 0); x.lineTo(from + w * (0.05 * ((n + i) % 5) - 0.02), h * 0.85); x.lineTo(from - w * (0.04 * ((n * 2 + i) % 6)), h * 0.85); x.fill()
  }
  x.fillStyle = '#08070b'
  for (let i = 0; i < 14; i++) { x.beginPath(); x.arc((w * (i + 0.4)) / 13, h * (0.86 + 0.04 * ((i * 7 + n) % 3)), w * 0.05, 0, 7); x.fill() }
  x.fillRect(0, h * 0.93, w, h)
  return canvas
}
const jpeg = async (canvas: HTMLCanvasElement) => (await canvasFile(canvas, 'image/jpeg', 0.85))!.arrayBuffer()

interface Kept { id: string; showId: string | null; revision: number; facts: CardFacts; layout: CardLayout; notes: string; photos: string[]; preview: string; updatedAt: string }
type Kind = 'journal' | 'card' | 'sendPhoto' | 'save' | 'saved' | 'remove'
export interface Kit { fail: { kind: Kind; code: ErrorCode; times: number; /** The request is carried out, only its answer is lost. */ after?: boolean }[]; calls: string[]; cards: Map<string, Kept>; files: Map<string, string>; bytes: Map<string, ArrayBuffer>; full: Journal['storage']['reason'] }
declare global { interface Window { journalKit?: Kit } }

function put(kit: Kit, id: string, bytes: ArrayBuffer) {
  const url = URL.createObjectURL(new Blob([bytes], { type: 'image/jpeg' }))
  kit.files.set(id, url)
  kit.bytes.set(url, bytes)
}
export async function build(withCards: boolean): Promise<Kit> {
  const kit: Kit = { fail: [], calls: [], cards: new Map(), files: new Map(), bytes: new Map(), full: null }
  if (!withCards) return kit
  await loadLettering(JSON.stringify(SHOWS))
  for (const [index, design, count, set, words] of CARDS) {
    const facts = SHOWS[index], pictures = new Map<string, Picture>(), ids: string[] = []
    await loadStamp(facts).catch(() => {})
    for (let i = 0; i < count; i++) {
      const id = crypto.randomUUID(), wide = (index + i) % 2 === 0, canvas = scene(index * 5 + i, wide ? 1200 : 900, wide ? 900 : 1200)
      ids.push(id); pictures.set(id, canvas)
      put(kit, id, await jpeg(canvas))
    }
    const start = startCard(facts, design, ids, designOf(design)!.palettes[set]).layout
    const layout = words ? { ...start, pieces: start.pieces.map((piece) => (piece.kind === 'text' && piece.slot === 'words' ? { ...piece, runs: [{ ...piece.runs[0], t: words }] } : piece)) } : start
    const id = crypto.randomUUID(), preview = await jpeg(drawPicture({ layout, facts, photo: (photo) => pictures.get(photo) ?? null }, 648))
    kit.cards.set(id, { id, showId: `show-${index}`, revision: 1, facts, layout, notes: index === 2 ? 'She played the old one after all.\n\nWe stood on the left by the sound desk, which turned out to be the best place in the room.' : '', photos: ids, preview: URL.createObjectURL(new Blob([preview], { type: 'image/jpeg' })), updatedAt: '2026-12-01T00:00:00Z' })
  }
  return kit
}

export function apiOf(kit: Kit): JournalApi {
  let view: Journal['view'] = null
  const saves = new Map<string, SaveResult>()
  const ask = async <T,>(kind: Kind, work: () => T | Promise<T>): Promise<T> => {
    kit.calls.push(kind)
    await new Promise((resolve) => setTimeout(resolve, 60))
    const fail = kit.fail.find((one) => one.kind === kind && one.times > 0)
    if (fail) fail.times--
    if (fail && !fail.after) throw new JournalError(fail.code)
    const answer = await work()
    if (fail) throw new JournalError(fail.code)
    return answer
  }
  const all = () => [...kit.cards.values()].sort((a, b) => b.facts.day.localeCompare(a.facts.day))
  const shows = (): CardShow[] => SHOWS.map((facts, index) => ({ showId: `show-${index}`, facts, posterUrl: null })).filter(({ showId }) => !all().some((card) => card.showId === showId))
  return {
    journal: () => ask('journal', () => ({ view, cards: all().map(({ id, showId, revision, facts, preview, updatedAt }) => ({ id, showId, revision, facts, previewUrl: preview, updatedAt })), shows: shows(), storage: { usedBytes: 0, limitBytes: 262144000, photosAllowed: !kit.full, reason: kit.full } })),
    card: (id) => ask('card', async (): Promise<JournalCard> => {
      const card = kit.cards.get(id)
      if (!card) throw new JournalError('not_found')
      return { ...structuredClone({ id: card.id, showId: card.showId, revision: card.revision, facts: card.facts, layout: card.layout, notes: card.notes }), showFacts: card.showId ? structuredClone(card.facts) : null, photos: card.photos.map((photo) => ({ id: photo, url: kit.files.get(photo) ?? null, bytes: 1 })), previewUrl: card.preview }
    }),
    cardOfShow: async (showId) => all().map(({ id, revision, facts, preview, updatedAt, ...card }) => ({ id, showId: card.showId, revision, facts, previewUrl: preview, updatedAt })).find((card) => card.showId === showId) ?? null,
    async picture(url) { const bytes = kit.bytes.get(url); if (!bytes) throw new JournalError('not_found'); return bytes.slice(0) },
    sendPhoto: ({ photoId, bytes }) => ask('sendPhoto', () => {
      if (kit.full) throw new JournalError(kit.full === 'member' ? 'member_full' : 'store_full')
      if (!readImageInfo(new Uint8Array(bytes))?.width) throw new JournalError('not_a_jpeg')
      put(kit, photoId, bytes)
    }),
    save: (request) => ask('save', () => {
      const { saveId, cardId, showId, baseRevision, layout, notes, previewId, photoIds } = request, card = kit.cards.get(cardId), other = all().find((one) => one.showId === showId && one.id !== cardId)
      if (other) throw new JournalError('card_exists', { cardId: other.id })
      if ((card?.revision ?? 0) !== baseRevision) throw new JournalError('revision', { revision: card?.revision ?? 0 })
      const lost = photoIds.filter((id) => !kit.files.has(id))
      if (lost.length) throw new JournalError('missing_photos', { photoIds: lost })
      const facts = card?.facts ?? SHOWS[Number(showId?.slice(5))], result: SaveResult = { saveId, cardId, revision: baseRevision + 1, photoIds }
      kit.cards.set(cardId, { id: cardId, showId, revision: result.revision, facts, layout: structuredClone(layout), notes, photos: [...photoIds], preview: kit.files.get(previewId)!, updatedAt: new Date().toISOString() })
      saves.set(saveId, result)
      return result
    }),
    saved: (saveId) => ask('saved', () => saves.get(saveId) ?? null),
    remove: (id) => ask('remove', () => { kit.cards.delete(id) }),
    setView: async (next) => { view = next },
  }
}

export const placeOfHref = (href: string): Place | null => {
  const url = new URL(href, 'https://kit.invalid'), [, section, journal, id, edit] = url.pathname.split('/')
  if (section === 'shows') return { at: 'show', showId: journal }
  if (section !== 'profile' || journal !== 'journal') return null
  if (!id) return { at: 'journal' }
  if (id === 'new') return { at: 'new', showId: url.searchParams.get('show') ?? undefined }
  return { at: edit ? 'edit' : 'card', id }
}

function Kit({ kit, first }: { kit: Kit; first: Place }) {
  const [place, setPlace] = useState(first), [api] = useState(() => apiOf(kit))
  const host = useMemo<JournalHost>(() => ({ member: MEMBER, api, go: (next) => { window.scrollTo(0, 0); setPlace(next) } }), [api])
  const page: ReactNode = place.at === 'journal' ? <ProfileShell title="Journal"><Gallery /></ProfileShell> : place.at === 'new' ? <NewCard key={place.showId} showId={place.showId} /> : place.at === 'card' ? <CardPage key={place.id} cardId={place.id} /> : place.at === 'edit' ? <CardEditor key={place.id} cardId={place.id} /> : <p>The page of {place.showId}</p>
  return (
    <JournalHostProvider value={host}>
      <div className="app-shell" data-place={place.at} onClickCapture={(event) => {
        const link = (event.target as HTMLElement).closest('a'), next = link && placeOfHref(link.href)
        if (next) { event.preventDefault(); event.stopPropagation(); host.go(next) }
      }}><ToastProvider>{page}</ToastProvider></div>
    </JournalHostProvider>
  )
}

export function JournalKit() {
  const [ready, setReady] = useState<{ kit: Kit; first: Place } | null>(null)
  useEffect(() => {
    let left = false
    const query = new URLSearchParams(window.location.search), at = query.get('at')
    void build(query.get('cards') !== '0').then((kit) => {
      if (left) return
      window.journalKit = kit
      const id = [...kit.cards.keys()][Number(query.get('n') ?? 1)]
      setReady({ kit, first: at === 'new' ? { at, showId: 'show-0' } : (at === 'card' || at === 'edit') && id ? { at, id } : { at: 'journal' } })
    })
    return () => { left = true }
  }, [])
  return ready ? <Kit {...ready} /> : <p className="m-4">Painting the cards</p>
}
