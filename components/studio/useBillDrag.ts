'use client'

import { useCallback, useEffect, useRef, useState, type PointerEvent as Press } from 'react'
import type { Tier } from '@/lib/studio/festival'

// Moving a set on the bill with the mouse or a finger, and off it: one that is let go outside the lineup is removed. Between two sets it takes that place;
// on the middle of another set the two play back to back. One artist of such a set is taken by their own name and goes the same ways. Everything it does can also be done in the artist's own dialog, which is the way for the
// keyboard and for assistive technology.

/** A finger that rests this long takes hold; one that moves sooner scrolls the page. */
const HOLD_MS = 240
const SLACK = 9
/** Near the upper or lower edge the page moves along. */
const EDGE = 96
/** So far outside the lineup an artist is on its way off the bill. At the sides a phone has little room, so there less is enough. */
const OUT = 24
const OUT_SIDE = 8
/** A finger has to stay out there for a moment: one that only meant to scroll the page has let go by then. */
const OUT_MS = 200

/** What is held: an entry of the bill by its number, or one artist of it by their place in the set. */
export interface Held { id: number; artist?: number }
/** Where it would go: before another entry of a tier or to its end, or, with `onto`, into that entry. `stay`: nothing would change. `no`: why it cannot go there. */
export interface Over { tier: Tier; before: number | null; onto?: number; stay?: true; no?: string }
/** At each side of an entry this much of it still means the place beside it; the rest of it means the entry itself. */
const SIDE = 0.27, SIDE_LEAST = 12, SIDE_MOST = 34

const idOf = (chip: HTMLElement) => Number(chip.dataset.act)

/** `may` says why a set or an artist cannot go somewhere; null where they can. The picture under the pointer covers what it is over, so it says whom (`nameOf`) it would join. */
export function useBillDrag(does: { may: (held: Held, to: Over) => string | null; nameOf: (id: number) => string; onDrop: (held: Held, to: Over) => void; onRemove: (held: Held) => void }) {
  const latest = useRef(does), stop = useRef<(() => void) | null>(null), dragged = useRef(false), [over, setOver] = useState<{ held: Held; to: Over | null; out: boolean } | null>(null)
  useEffect(() => { latest.current = does })
  useEffect(() => () => stop.current?.(), [])

  const onPointerDown = useCallback((event: Press<HTMLElement>) => {
    const chip = (event.target as Element).closest<HTMLElement>('[data-act]')
    dragged.current = false
    if (!chip || event.button !== 0 || !event.isPrimary || stop.current) return
    const { pointerId, clientX, clientY } = event, finger = event.pointerType !== 'mouse', one = (event.target as Element).closest<HTMLElement>('[data-artist]'), id = idOf(chip), held: Held = one ? { id, artist: Number(one.dataset.artist) } : { id }, box = (one ?? chip).getBoundingClientRect(), bill = event.currentTarget, gone = new AbortController(), { signal } = gone
    let at = { x: clientX, y: clientY }, ghost: HTMLElement | null = null, to: Over | null = null, frame = 0, left = 0, out = false
    let hold: ReturnType<typeof setTimeout> | undefined

    const look = () => {
      // The picture stays in the window, also where the finger is at its very edge.
      const aside = Math.max(4 - box.left, Math.min(at.x - clientX, innerWidth - 4 - box.right))
      ghost!.style.translate = `${aside}px ${at.y - clientY}px`
      const room = bill.getBoundingClientRect(), beyond = at.x < room.left - OUT_SIDE || at.x > room.right + OUT_SIDE || at.y < room.top - OUT || at.y > room.bottom + OUT
      if (!beyond) left = 0; else left ||= performance.now()
      const leaving = beyond && performance.now() - left >= (finger ? OUT_MS : 0)
      if (leaving !== out) {
        out = leaving
        ghost!.toggleAttribute('data-out', out)
        if (out && finger) navigator.vibrate?.(8)
        show(beyond ? null : to)
      }
      if (beyond) { if (to) show(null); return }
      const next = placeAt(document.elementFromPoint(at.x, at.y))
      if (JSON.stringify(next) !== JSON.stringify(to)) { if (next?.onto && next.onto !== to?.onto && finger) navigator.vibrate?.(8); show(next) }
    }
    const show = (next: Over | null) => {
      to = next
      const says = out ? 'Remove' : to?.no ?? (to?.onto ? `b2b with ${latest.current.nameOf(to.onto)}` : '')
      if (says) ghost!.dataset.says = says; else delete ghost!.dataset.says
      setOver({ held, to, out })
    }
    const placeAt = (under: Element | null): Over | null => {
      const lane = under?.closest<HTMLElement>('[data-tier]'), other = under?.closest<HTMLElement>('[data-act]')
      if (!lane) return null
      const tier = Number(lane.dataset.tier) as Tier, sure = (next: Over): Over => { const no = latest.current.may(held, next); return no ? { ...next, no } : next }
      if (other) {
        const mine = idOf(other) === id, side = other.getBoundingClientRect(), edge = Math.min(SIDE_MOST, Math.max(SIDE_LEAST, side.width * SIDE)), inside = at.x > side.left + edge && at.x < side.right - edge
        if (mine && (!one || inside)) return { tier, before: null, stay: true }
        if (inside) return sure({ tier, before: null, onto: idOf(other) })
      }
      // Beside an entry, between two lines or behind the last one: the first entry that is read after this point.
      const after = [...lane.querySelectorAll<HTMLElement>('[data-act]')].filter((entry) => one || idOf(entry) !== id).find((entry) => { const { left, top, bottom, width } = entry.getBoundingClientRect(); return at.y < top || (at.y <= bottom && at.x < left + width / 2) })
      return sure({ tier, before: after ? idOf(after) : null })
    }
    const along = () => {
      // Only while the lineup goes on there; past its end there is nothing to reach.
      const room = bill.getBoundingClientRect(), by = at.y < EDGE && room.top < EDGE ? -9 : at.y > innerHeight - EDGE && room.bottom > innerHeight - EDGE ? 9 : 0
      if (by) scrollBy(0, by)
      if (by || (left && !out)) look()
      frame = requestAnimationFrame(along)
    }
    const take = () => {
      ghost = (one ?? chip).cloneNode(true) as HTMLElement
      ghost.classList.add('st-held')
      const { fontSize, fontWeight } = getComputedStyle(one ?? chip)
      ghost.removeAttribute('data-act')
      ghost.removeAttribute('data-artist')
      if (one) ghost.classList.add('st-act')
      ghost.setAttribute('aria-hidden', 'true')
      Object.assign(ghost.style, { left: `${box.left}px`, top: `${box.top}px`, ...(one ? {} : { width: `${box.width}px`, height: `${box.height}px` }), fontSize, fontWeight })
      document.body.append(ghost)
      dragged.current = true
      if (finger) navigator.vibrate?.(8)
      show(null)
      look()
      frame = requestAnimationFrame(along)
    }
    const end = () => {
      clearTimeout(hold)
      cancelAnimationFrame(frame)
      gone.abort()
      ghost?.remove()
      ghost = null
      stop.current = null
      setOver(null)
      // That click comes at once, or, where the drag ended elsewhere, never.
      setTimeout(() => { dragged.current = false })
    }
    stop.current = end
    if (finger) hold = setTimeout(take, HOLD_MS)
    window.addEventListener('pointermove', (move) => {
      if (move.pointerId !== pointerId) return
      at = { x: move.clientX, y: move.clientY }
      if (ghost) look()
      else if (Math.hypot(at.x - clientX, at.y - clientY) > (finger ? SLACK : 5)) { if (finger) end(); else take() }
    }, { signal })
    window.addEventListener('pointerup', (up) => { if (up.pointerId !== pointerId) return; const drop = ghost && to, removed = ghost && out; end(); if (removed) latest.current.onRemove(held); else if (drop && !drop.stay && !drop.no) latest.current.onDrop(held, drop) }, { signal })
    window.addEventListener('pointercancel', end, { signal })
    window.addEventListener('keydown', (key) => { if (key.key === 'Escape' && ghost) { key.preventDefault(); end() } }, { signal })
    // Once something is held, the finger moves it and not the page.
    window.addEventListener('touchmove', (move) => { if (ghost) move.preventDefault() }, { signal, passive: false })
    window.addEventListener('contextmenu', (menu) => { if (finger) menu.preventDefault() }, { signal })
  }, [])
  /** The click a browser sends after a drag is not a tap on the artist. */
  const wasDragged = useCallback(() => dragged.current, [])
  return { over, onPointerDown, wasDragged }
}
