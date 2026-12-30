'use client'

import { useCallback, useEffect, useState } from 'react'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { IconButton } from '@/components/ui/button'

// Rows that scroll sideways. Fingers, trackpads and the keyboard move them as the browser does; this adds the mouse, which can hold a row and pull it, and two
// buttons where a mouse is used and there is more to see.

/** A mouse that moved this far while it is held pulls the row; less is a click with an unsteady hand. */
const PULLS_AT = 6
/** How far a row runs on after it was let go, in milliseconds at the speed it had, and how long it may take. */
const RUNS_MS = 160, SETTLES_MS = 700
const still = () => matchMedia('(prefers-reduced-motion: reduce)').matches

/** Lets a mouse pull the row, and answers how to stop that. What was pulled is not opened. */
function pullable(row: HTMLElement): () => void {
  let settled = 0, pulled = false
  const settle = () => { clearTimeout(settled); delete row.dataset.pulled }
  const down = (event: PointerEvent) => {
    pulled = false
    if (event.pointerType !== 'mouse' || event.button !== 0 || row.scrollWidth <= row.clientWidth + 1 || (event.target as Element).closest('input, textarea')) return
    settle()
    const from = event.clientX, start = row.scrollLeft
    let last = { x: from, at: event.timeStamp }, speed = 0
    const move = (next: PointerEvent) => {
      if (!(next.buttons & 1)) { end(); return }
      if (!pulled) {
        if (Math.abs(next.clientX - from) < PULLS_AT) return
        pulled = true
        row.dataset.pulled = 'true'
        getSelection()?.removeAllRanges()
      }
      row.scrollLeft = start + from - next.clientX
      const took = next.timeStamp - last.at
      if (took > 0) { speed = speed * 0.4 + ((last.x - next.clientX) / took) * 0.6; last = { x: next.clientX, at: next.timeStamp } }
    }
    const end = (up?: PointerEvent) => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', end)
      window.removeEventListener('pointercancel', end)
      if (!pulled) return
      // The click that follows belongs to the pull. It comes at once, or not at all.
      setTimeout(() => { pulled = false }, 0)
      const run = still() || !up || up.timeStamp - last.at > 80 ? 0 : speed * RUNS_MS
      if (!run) { settle(); return }
      row.scrollTo({ left: row.scrollLeft + run, behavior: 'smooth' })
      settled = window.setTimeout(settle, SETTLES_MS)
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', end)
    window.addEventListener('pointercancel', end)
  }
  const click = (event: MouseEvent) => { if (pulled) { event.preventDefault(); event.stopPropagation() } }
  // The browser would carry the link or the picture away instead.
  const carry = (event: DragEvent) => event.preventDefault()
  row.addEventListener('pointerdown', down)
  row.addEventListener('click', click, true)
  row.addEventListener('dragstart', carry)
  return () => { settle(); row.removeEventListener('pointerdown', down); row.removeEventListener('click', click, true); row.removeEventListener('dragstart', carry) }
}

export interface Rail { /** For the row itself, as its `ref`. */ hold: (row: HTMLElement | null) => void; row: HTMLElement | null; /** Where there is more. */ ends: { start: boolean; end: boolean }; move: (by: 1 | -1) => void }
/** `of` names what is in the row: when it changes, its length is looked at again. */
export function useRail(of: unknown): Rail {
  const [row, hold] = useState<HTMLElement | null>(null), [ends, setEnds] = useState({ start: false, end: false })
  useEffect(() => (row ? pullable(row) : undefined), [row])
  useEffect(() => {
    if (!row) return
    const check = () => {
      const { scrollLeft, clientWidth, scrollWidth } = row, start = scrollLeft > 4, end = scrollLeft + clientWidth < scrollWidth - 4
      setEnds((now) => (now.start === start && now.end === end ? now : { start, end }))
    }
    // The first call comes at once.
    const sized = new ResizeObserver(check)
    sized.observe(row)
    row.addEventListener('scroll', check, { passive: true })
    return () => { sized.disconnect(); row.removeEventListener('scroll', check) }
  }, [row, of])
  const move = useCallback((by: 1 | -1) => row?.scrollBy({ left: by * row.clientWidth * 0.8, behavior: still() ? 'instant' : 'smooth' }), [row])
  return { hold, row, ends, move }
}

/** The two buttons, for a mouse. They are not there when the whole row is in sight. */
export function RailSteps({ rail: { ends, move }, of }: { rail: Pick<Rail, 'ends' | 'move'>; of: string }) {
  if (!ends.start && !ends.end) return null
  return (
    <span className="jg-steps">
      <IconButton label={`Back in ${of}`} disabled={!ends.start} onClick={() => move(-1)}><ChevronLeft aria-hidden="true" /></IconButton>
      <IconButton label={`Further in ${of}`} disabled={!ends.end} onClick={() => move(1)}><ChevronRight aria-hidden="true" /></IconButton>
    </span>
  )
}
