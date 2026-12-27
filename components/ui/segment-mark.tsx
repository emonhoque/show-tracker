"use client"

import * as React from "react"

import { EASE, MOTION, prefersReducedMotion } from "@/lib/motion"

/** Where the mark of a group was a moment ago. It exists only while React replaces one mark with the next. */
const leaving = new WeakMap<Element, { segment: Element; box: { left: number; right: number } | null }>()

/**
 * The background and edge of the selected segment (segmented controls and tabs). It lies in the selected segment, under every label, so it
 * always fits and is right from the first paint. When another segment is selected, the new mark starts where the old one was and slides
 * into place; a switch during the slide goes on from there. Nothing waits for it, and with reduced motion it is there at once.
 */
export function SegmentMark() {
  const ref = React.useRef<HTMLSpanElement>(null)
  React.useLayoutEffect(() => {
    const mark = ref.current
    const segment = mark?.parentElement
    const list = segment?.parentElement
    if (!mark || !segment || !list) return
    const start = () => list.getBoundingClientRect().left
    let slide: Animation | undefined
    const before = leaving.get(list)
    if (before && (before.box || (before.segment !== segment && before.segment.isConnected)) && !prefersReducedMotion() && typeof mark.animate === "function") {
      const style = getComputedStyle(mark)
      const rest = { left: parseFloat(style.left) || 0, right: parseFloat(style.right) || 0 }
      const to = mark.getBoundingClientRect()
      let from = before.box
      if (!from) {
        const old = before.segment.getBoundingClientRect()
        from = { left: old.left + before.segment.clientLeft + rest.left - start(), right: old.right - rest.right - start() }
      }
      slide = mark.animate([
        { left: `${rest.left + from.left + start() - to.left}px`, right: `${rest.right + to.right - from.right - start()}px` },
        { left: `${rest.left}px`, right: `${rest.right}px` },
      ], { duration: MOTION.base, easing: EASE.standard })
    }
    return () => {
      const { left, right } = slide?.playState === "running" ? mark.getBoundingClientRect() : { left: 0, right: 0 }
      const entry = { segment, box: right > left ? { left: left - start(), right: right - start() } : null }
      slide?.cancel()
      leaving.set(list, entry)
      queueMicrotask(() => { if (leaving.get(list) === entry) leaving.delete(list) })
    }
  }, [])
  return <span ref={ref} aria-hidden="true" data-slot="segment-mark" className="pointer-events-none absolute -inset-px -z-1 rounded-control border border-primary bg-accent" />
}
