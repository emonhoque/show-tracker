'use client'

import { useCallback, useEffect, useRef, useState, type PointerEvent as Press } from 'react'
import type { Tier } from '@/lib/studio/festival'

// Moving an artist on the bill with the mouse or a finger, and off it: one that is let go outside the lineup is removed. Everything it does can also be done in the artist's own dialog, which is the way for the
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

/** Entries of the bill by their number; the same artist may be there several times. */
export interface Over { id: number; tier: Tier; before: number | null }

const idOf = (chip: HTMLElement) => Number(chip.dataset.act)

export function useBillDrag(onDrop: (to: Over) => void, onRemove: (id: number) => void) {
  const latest = useRef({ onDrop, onRemove }), stop = useRef<(() => void) | null>(null), dragged = useRef(false), [over, setOver] = useState<{ id: number; to: Over | null; out: boolean } | null>(null)
  useEffect(() => { latest.current = { onDrop, onRemove } })
  useEffect(() => () => stop.current?.(), [])

  const onPointerDown = useCallback((event: Press<HTMLElement>) => {
    const chip = (event.target as Element).closest<HTMLElement>('[data-act]')
    dragged.current = false
    if (!chip || event.button !== 0 || !event.isPrimary || stop.current) return
    const { pointerId, clientX, clientY } = event, finger = event.pointerType !== 'mouse', id = idOf(chip), box = chip.getBoundingClientRect(), bill = event.currentTarget, gone = new AbortController(), { signal } = gone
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
        setOver({ id, to: beyond ? null : to, out })
      }
      if (beyond) { if (to) { to = null; setOver({ id, to, out }) } return }
      const under = document.elementFromPoint(at.x, at.y), lane = under?.closest<HTMLElement>('[data-tier]'), other = under?.closest<HTMLElement>('[data-act]')
      let next: Over | null = null
      if (lane) {
        const ids = [...lane.querySelectorAll<HTMLElement>('[data-act]')].map(idOf).filter((one) => one !== id)
        const near = other && idOf(other) !== id ? other : null, i = near ? ids.indexOf(idOf(near)) : -1, side = near?.getBoundingClientRect()
        next = { id, tier: Number(lane.dataset.tier) as Tier, before: side ? (at.x < side.left + side.width / 2 ? ids[i] : ids[i + 1]) ?? null : other ? id : null }
      }
      if (next?.tier !== to?.tier || next?.before !== to?.before) { to = next; setOver({ id, to, out }) }
    }
    const along = () => {
      // Only while the lineup goes on there; past its end there is nothing to reach.
      const room = bill.getBoundingClientRect(), by = at.y < EDGE && room.top < EDGE ? -9 : at.y > innerHeight - EDGE && room.bottom > innerHeight - EDGE ? 9 : 0
      if (by) scrollBy(0, by)
      if (by || (left && !out)) look()
      frame = requestAnimationFrame(along)
    }
    const take = () => {
      ghost = chip.cloneNode(true) as HTMLElement
      ghost.classList.add('st-held')
      const { fontSize, fontWeight } = getComputedStyle(chip)
      ghost.removeAttribute('data-act')
      ghost.setAttribute('aria-hidden', 'true')
      Object.assign(ghost.style, { left: `${box.left}px`, top: `${box.top}px`, width: `${box.width}px`, height: `${box.height}px`, fontSize, fontWeight })
      document.body.append(ghost)
      dragged.current = true
      if (finger) navigator.vibrate?.(8)
      setOver({ id, to: null, out })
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
    window.addEventListener('pointerup', (up) => { if (up.pointerId !== pointerId) return; const drop = ghost && to, removed = ghost && out; end(); if (removed) latest.current.onRemove(id); else if (drop && drop.before !== id) latest.current.onDrop(drop) }, { signal })
    window.addEventListener('pointercancel', end, { signal })
    window.addEventListener('keydown', (key) => { if (key.key === 'Escape' && ghost) { key.preventDefault(); end() } }, { signal })
    // Once an artist is held, the finger moves the artist and not the page.
    window.addEventListener('touchmove', (move) => { if (ghost) move.preventDefault() }, { signal, passive: false })
    window.addEventListener('contextmenu', (menu) => { if (finger) menu.preventDefault() }, { signal })
  }, [])
  /** The click a browser sends after a drag is not a tap on the artist. */
  const wasDragged = useCallback(() => dragged.current, [])
  return { over, onPointerDown, wasDragged }
}
