'use client'

import { useCallback, useEffect, useRef, useState, type PointerEvent as Press } from 'react'
import type { Tier } from '@/lib/studio/festival'

// Moving an artist on the bill with the mouse or a finger. Everything it does can also be done in the artist's own dialog, which is the way for the
// keyboard and for assistive technology.

/** A finger that rests this long takes hold; one that moves sooner scrolls the page. */
const HOLD_MS = 240
const SLACK = 9
/** Near the upper or lower edge the page moves along. */
const EDGE = 96

/** Entries of the bill by their number; the same artist may be there several times. */
export interface Over { id: number; tier: Tier; before: number | null }

const idOf = (chip: HTMLElement) => Number(chip.dataset.act)

export function useBillDrag(onDrop: (to: Over) => void) {
  const latest = useRef(onDrop), stop = useRef<(() => void) | null>(null), dragged = useRef(false), [over, setOver] = useState<{ id: number; to: Over | null } | null>(null)
  useEffect(() => { latest.current = onDrop })
  useEffect(() => () => stop.current?.(), [])

  const onPointerDown = useCallback((event: Press<HTMLElement>) => {
    const chip = (event.target as Element).closest<HTMLElement>('[data-act]')
    dragged.current = false
    if (!chip || event.button !== 0 || !event.isPrimary || stop.current) return
    const { pointerId, clientX, clientY } = event, finger = event.pointerType !== 'mouse', id = idOf(chip), box = chip.getBoundingClientRect(), gone = new AbortController(), { signal } = gone
    let at = { x: clientX, y: clientY }, ghost: HTMLElement | null = null, to: Over | null = null, frame = 0
    let hold: ReturnType<typeof setTimeout> | undefined

    const look = () => {
      ghost!.style.translate = `${at.x - clientX}px ${at.y - clientY}px`
      const under = document.elementFromPoint(at.x, at.y), lane = under?.closest<HTMLElement>('[data-tier]'), other = under?.closest<HTMLElement>('[data-act]')
      let next: Over | null = null
      if (lane) {
        const ids = [...lane.querySelectorAll<HTMLElement>('[data-act]')].map(idOf).filter((one) => one !== id)
        const near = other && idOf(other) !== id ? other : null, i = near ? ids.indexOf(idOf(near)) : -1, side = near?.getBoundingClientRect()
        next = { id, tier: Number(lane.dataset.tier) as Tier, before: side ? (at.x < side.left + side.width / 2 ? ids[i] : ids[i + 1]) ?? null : other ? id : null }
      }
      if (next?.tier !== to?.tier || next?.before !== to?.before) { to = next; setOver({ id, to }) }
    }
    const along = () => {
      const by = at.y < EDGE ? -9 : at.y > innerHeight - EDGE ? 9 : 0
      if (by) { scrollBy(0, by); look() }
      frame = requestAnimationFrame(along)
    }
    const take = () => {
      ghost = chip.cloneNode(true) as HTMLElement
      ghost.classList.add('st-held')
      ghost.removeAttribute('data-act')
      ghost.setAttribute('aria-hidden', 'true')
      Object.assign(ghost.style, { left: `${box.left}px`, top: `${box.top}px`, width: `${box.width}px`, height: `${box.height}px` })
      document.body.append(ghost)
      dragged.current = true
      if (finger) navigator.vibrate?.(8)
      setOver({ id, to: null })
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
    window.addEventListener('pointerup', (up) => { if (up.pointerId !== pointerId) return; const drop = ghost && to; end(); if (drop && drop.before !== id) latest.current(drop) }, { signal })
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
