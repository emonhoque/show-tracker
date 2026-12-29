'use client'

import { useEffect, useRef, useSyncExternalStore } from 'react'
import { penOf, type Pen } from '@/lib/journal/draw/canvas'
import { lateLettering, onLateLettering } from '@/lib/journal/draw/type'

// Small pictures made by the drawing code: designs, papers, stickers. They are painted one after the other and in short turns, so that a tap is
// never held up by them.

const TURN_MS = 14
const jobs = new Map<HTMLCanvasElement, () => void>()
let running = false
function turn() {
  const until = performance.now() + TURN_MS
  for (const [canvas, job] of jobs) {
    jobs.delete(canvas)
    try { job() } catch { /* an empty place instead of a picture */ }
    if (performance.now() > until) break
  }
  running = jobs.size > 0
  if (running) setTimeout(turn, 0)
}

const never = () => 0
/** `of` names what is painted: another name paints it again, and so does a font that came late. */
export function Painted({ width, height, of, paint, className }: { width: number; height: number; of: string; paint: (x: Pen, width: number, height: number) => void; className?: string }) {
  const canvas = useRef<HTMLCanvasElement>(null), latest = useRef(paint), late = useSyncExternalStore(onLateLettering, lateLettering, never)
  useEffect(() => { latest.current = paint })
  useEffect(() => {
    const here = canvas.current!
    jobs.set(here, () => {
      const x = penOf(here)
      x.setTransform(1, 0, 0, 1, 0, 0)
      x.clearRect(0, 0, here.width, here.height)
      latest.current(x, here.width, here.height)
    })
    if (!running) { running = true; setTimeout(turn, 0) }
    return () => { jobs.delete(here) }
  }, [of, width, height, late])
  return <canvas ref={canvas} width={width} height={height} className={className} aria-hidden="true" />
}
