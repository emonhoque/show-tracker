'use client'

import { useEffect, useRef, useState } from 'react'
import { Painted } from '@/components/journal/Painted'
import type { Pen, Picture } from '@/lib/journal/draw/canvas'
import { lettersOf, loadPosterWith, loadTicketWith } from '@/components/studio/lettering'
import { loadStamp } from '@/lib/journal/draw/stamp'
import type { CardFacts } from '@/lib/journal/document'
import { dayWords } from '@/lib/journal/facts'
import { drawPoster } from '@/lib/studio/draw/poster'
import { drawTicket, TICKET_ROOM, type StubView } from '@/lib/studio/draw/stub'
import { billWords, type FestivalDocument, type PosterDesign } from '@/lib/studio/festival'
import { posterOf } from '@/lib/studio/requests'
import type { StubDesign, StubFacts } from '@/lib/studio/stub'

// Pictures of stubs and posters on the pages. They are drawn from the saved choices, never downloaded, and only while they are near the window: a long
// wall holds no more of them than a phone has memory for.

const NEAR = '700px'
const DENSITY = 2

/** Where the browser says nothing about nearness, everything is near. In a short row on the front page the row counts, so nothing is empty when it comes in from the side. */
function useNear() {
  const place = useRef<HTMLSpanElement>(null), [width, setWidth] = useState(0)
  useEffect(() => {
    const here = place.current!, measure = () => setWidth(Math.round(here.clientWidth * Math.min(DENSITY, window.devicePixelRatio || 1)))
    if (typeof IntersectionObserver === 'undefined') { measure(); return }
    const seen = new IntersectionObserver((entries) => { if (entries.at(-1)!.isIntersecting) measure(); else setWidth(0) }, { rootMargin: NEAR })
    // Another size of the window: drawn again, but not for every pixel.
    const sized = new ResizeObserver(() => setWidth((now) => { const next = Math.round(here.clientWidth * Math.min(DENSITY, window.devicePixelRatio || 1)); return now && Math.abs(next - now) > now * 0.12 ? next : now }))
    seen.observe(here.closest('.st-row') ?? here)
    sized.observe(here)
    return () => { seen.disconnect(); sized.disconnect() }
  }, [])
  return [place, width] as const
}

/** The lettering of a ticket, and the venue's stamp where one is printed. The answer names what is loaded, and stays while more is loading: a design is only shown with its own letters. */
function useTicketWith(design: StubDesign, note: string, facts: StubFacts, near: boolean) {
  const [here, setHere] = useState<{ design: StubDesign; of: string } | null>(null)
  useEffect(() => {
    if (!near) return
    let left = false
    const stamp: CardFacts | null = design === 'press' ? facts : null
    void Promise.all([loadTicketWith({ design, note }, facts), stamp && loadStamp(stamp).catch(() => {})]).then(() => { if (!left) setHere({ design, of: `${note}${facts.showName}` }) }, () => {})
    return () => { left = true }
  }, [design, note, facts, near])
  return here
}

/** The show's poster, where the design is printed from it. */
export function usePoster(url: string | null, wanted: boolean): Picture | null {
  const [here, setHere] = useState<{ url: string; poster: Picture | null } | null>(null)
  useEffect(() => {
    if (!url || !wanted) return
    let left = false
    void posterOf(url).then((poster) => { if (!left) setHere({ url, poster }) })
    return () => { left = true }
  }, [url, wanted])
  return wanted && here && here.url === url ? here.poster : null
}

interface Ticket { document: StubView['document']; facts: StubFacts; posterUrl: string | null }
const wordsOf = ({ showName, day, venue, again }: StubFacts) => [showName, venue, dayWords(day).long, ...(again ? [`${again.artist} seen ${again.times} times`] : [])].filter(Boolean).join(', ')

/** `parts`: the stub, the part that stays at the door, or both before they are torn. */
export function TicketPicture({ document, facts, posterUrl, part = 'stub', torn = part !== 'whole', decorative, className = '' }: Ticket & { part?: 'stub' | 'door' | 'whole'; torn?: boolean; decorative?: boolean; className?: string }) {
  const [place, width] = useNear(), printed = document.design === 'poster', poster = usePoster(posterUrl, printed && width > 0)
  const here = useTicketWith(document.design, document.note, facts, width > 0)
  const { w, h } = part === 'whole' ? { w: WHOLE, h: TICKET_ROOM.stub.h } : TICKET_ROOM[part], view: StubView | null = here && { document: here.design === document.design ? document : { ...document, design: here.design }, facts, poster }
  return (
    <span ref={place} className={`st-drawn ${className}`} style={{ aspectRatio: `${w} / ${h}` }} {...(decorative ? { 'aria-hidden': true } : { role: 'img', 'aria-label': `${part === 'whole' ? 'Ticket' : 'Ticket stub'}, ${wordsOf(facts)}` })}>
      {width > 0 && view && <Painted width={width} height={Math.round((width * h) / w)} of={`${here!.of}${JSON.stringify([view.document, facts])}${poster ? 1 : 0}${torn}`} paint={(x: Pen) => {
        x.scale(width / w, width / w)
        if (part !== 'stub') drawTicket(x, view, 'door', torn)
        if (part === 'whole') x.translate(DOOR_ROOM, 0)
        if (part !== 'door') drawTicket(x, view, 'stub', torn)
      }} />}
    </span>
  )
}
/** The two parts lie edge to edge: the room for the shadow around each is taken off once. */
const DOOR_ROOM = TICKET_ROOM.door.w - 60
const WHOLE = DOOR_ROOM + TICKET_ROOM.stub.w

/** Loads what a poster is drawn with, once it is near. The answer says what is here: another design only takes the place of the one before when it can be drawn. */
function usePosterWith(design: PosterDesign, text: string, near: boolean) {
  const [here, setHere] = useState<{ design: PosterDesign; text: string } | null>(null)
  useEffect(() => {
    if (!near) return
    let left = false
    // A design that did not come, without a connection for example, is asked for again when the poster is shown the next time.
    void loadPosterWith(design, text).then(() => { if (!left) setHere({ design, text }) }, () => {})
    return () => { left = true }
  }, [design, text, near])
  return here
}

export function PosterPicture({ festival, words = true, decorative, className = '' }: { festival: FestivalDocument; words?: boolean; decorative?: boolean; className?: string }) {
  const [place, width] = useNear(), here = usePosterWith(festival.design, lettersOf(festival), width > 0)
  return (
    <span ref={place} className={`st-drawn st-sheet ${className}`} style={{ aspectRatio: '4 / 5' }} {...(decorative ? { 'aria-hidden': true } : { role: 'img', 'aria-label': `Poster for ${festival.name.trim() || 'an untitled festival'}, ${billWords(festival)}` })}>
      {width > 0 && here && <Painted width={width} height={Math.round(width * 1.25)} of={`${here.design}${here.text}${words}${JSON.stringify(festival)}`} paint={(x: Pen) => { x.scale(width / 1080, width / 1080); drawPoster(x, { ...festival, design: here.design }, width, words) }} />}
    </span>
  )
}
