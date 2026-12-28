'use client'

import { useEffect, useRef, type HTMLAttributes, type PointerEvent, type ReactNode } from 'react'
import { EDGE_GUARD, classify, followOffset, progress, resolveRelease, type SwipeDirection } from '@/lib/notifications/swipe'

/*
 * One list row that can be swiped on a touch screen (V2.2 WS-B, FT-0344). Swiping is an addition for touch and pen: the row's own
 * buttons stay, so nothing depends on the gesture, and a mouse never swipes. The rules (when a touch is a scroll, how far commits)
 * are in `lib/notifications/swipe.ts`. The row follows the finger on its own surface with the action it would run revealed
 * behind it; past 40 percent of its width it commits, a shorter swipe springs back. Motion is skipped under reduced motion
 * (the row still follows the finger, since the member is moving it, but nothing slides, springs or collapses on its own).
 */

export interface SwipeAction {
  label: string
  icon: ReactNode
  /** Whether the row leaves the list when this runs (it slides out and collapses), or stays and springs back (a toggle). */
  removes: boolean
  onCommit: () => void
}

interface SwipeRowProps extends Omit<HTMLAttributes<HTMLLIElement>, 'children'> {
  /** What swiping left does. */
  left?: SwipeAction
  /** What swiping right does. */
  right?: SwipeAction
  /** The swipe's alternative for a touch screen (WCAG 2.5.1): pressing and holding without moving. */
  onLongPress?: () => void
  disabled?: boolean
  surfaceClassName?: string
  children: ReactNode
}

const SLIDE_MS = 160
const COLLAPSE_MS = 170
/** How long a touch must rest, unmoved, to count as pressing and holding. */
export const LONG_PRESS_MS = 500

const reducedMotion = () => typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true

interface Touch { id: number; x0: number; y0: number; axis: 'pending' | 'horizontal' | 'vertical'; width: number; dx: number }

export function SwipeRow({ left, right, onLongPress, disabled = false, surfaceClassName, className, children, ...rest }: SwipeRowProps) {
  const row = useRef<HTMLLIElement>(null)
  const surface = useRef<HTMLDivElement>(null)
  const touch = useRef<Touch | null>(null)
  const suppressClick = useRef(false)
  const committing = useRef(false)
  const lastType = useRef('mouse')
  const holdTimer = useRef<number | null>(null)
  /** A finger or pen is down on the row. Text selection is held off only then, so a mouse and the keyboard keep selecting. */
  const pressing = useRef(false)
  const timers = useRef<number[]>([])
  useEffect(() => { const pending = timers.current; return () => pending.forEach((timer) => window.clearTimeout(timer)) }, [])
  const clearHold = () => { if (holdTimer.current !== null) { window.clearTimeout(holdTimer.current); holdTimer.current = null } }
  useEffect(() => clearHold, [])
  const later = (run: () => void, ms: number) => { timers.current.push(window.setTimeout(run, ms)) }
  // The CSS (notifications.css) already keeps a touch screen from selecting text in the row. Where a device does not report a coarse
  // pointer (an iPad with a trackpad attached) or the system starts a selection anyway, a held touch still never selects.
  useEffect(() => {
    const element = surface.current
    if (!element) return
    const hold = (event: Event) => { if (pressing.current) event.preventDefault() }
    element.addEventListener('selectstart', hold)
    return () => element.removeEventListener('selectstart', hold)
  }, [])
  const release = () => { window.setTimeout(() => { if (!touch.current) pressing.current = false }, 0) }

  const available = (direction: SwipeDirection) => (direction === 'left' ? left : right)

  const show = (dx: number, width: number) => {
    const element = surface.current
    const li = row.current
    if (!element || !li) return
    const direction: SwipeDirection = dx < 0 ? 'left' : 'right'
    const offset = available(direction) ? followOffset(dx, width) : 0
    const amount = offset === 0 ? 0 : progress(dx, width)
    element.style.transition = 'none'
    element.style.transform = offset === 0 ? '' : `translate3d(${offset}px, 0, 0)`
    li.dataset.swipe = offset === 0 ? '' : direction
    li.dataset.armed = amount >= 1 ? 'true' : 'false'
    li.style.setProperty('--swipe-progress', String(amount))
  }

  const springBack = () => {
    const element = surface.current
    const li = row.current
    if (!element || !li) return
    element.style.transition = reducedMotion() ? 'none' : 'transform 240ms cubic-bezier(0.22, 1, 0.36, 1)'
    element.style.transform = ''
    li.dataset.swipe = ''
    li.dataset.armed = 'false'
    li.style.setProperty('--swipe-progress', '0')
  }

  const commit = (direction: SwipeDirection) => {
    const action = available(direction)
    const element = surface.current
    const li = row.current
    if (!action || !element || !li || committing.current) { springBack(); return }
    if (!action.removes) { springBack(); action.onCommit(); return }
    committing.current = true
    if (reducedMotion()) { action.onCommit(); return }
    element.style.transition = `transform ${SLIDE_MS}ms ease-out`
    element.style.transform = `translate3d(${direction === 'left' ? '-100%' : '100%'}, 0, 0)`
    later(() => {
      li.style.height = `${li.offsetHeight}px`
      void li.offsetHeight
      li.style.transition = `height ${COLLAPSE_MS}ms ease, opacity ${COLLAPSE_MS}ms ease`
      li.style.height = '0px'
      li.style.opacity = '0'
      later(() => action.onCommit(), COLLAPSE_MS)
    }, SLIDE_MS)
  }

  const down = (event: PointerEvent<HTMLDivElement>) => {
    // Touch and pen only; a mouse uses the buttons. A button is never the start of a swipe. The screen's left edge is the system's back gesture.
    lastType.current = event.pointerType
    pressing.current = event.pointerType !== 'mouse'
    if (disabled || committing.current || event.pointerType === 'mouse' || !event.isPrimary) return
    if ((event.target as Element).closest('button')) return
    if (event.clientX < EDGE_GUARD) return
    touch.current = { id: event.pointerId, x0: event.clientX, y0: event.clientY, axis: 'pending', width: event.currentTarget.getBoundingClientRect().width, dx: 0 }
    clearHold()
    if (onLongPress) {
      holdTimer.current = window.setTimeout(() => {
        holdTimer.current = null
        // Still resting where it began: this is a press and hold, not a swipe or a scroll. The click that follows must not open the row.
        if (touch.current?.axis !== 'pending') return
        touch.current.axis = 'vertical'
        suppressClick.current = true
        window.setTimeout(() => { suppressClick.current = false }, 600)
        // A selection the system began during the hold is let go, so only the row's own menu opens.
        const selection = window.getSelection?.()
        if (selection && !selection.isCollapsed && row.current?.contains(selection.anchorNode)) selection.removeAllRanges()
        onLongPress()
      }, LONG_PRESS_MS)
    }
  }

  const move = (event: PointerEvent<HTMLDivElement>) => {
    const current = touch.current
    if (!current || current.id !== event.pointerId || current.axis === 'vertical') return
    const dx = event.clientX - current.x0
    if (current.axis === 'pending') {
      const axis = classify(dx, event.clientY - current.y0)
      if (axis === 'pending') return
      clearHold()
      current.axis = axis
      if (axis === 'vertical') return
      suppressClick.current = true
      try { event.currentTarget.setPointerCapture?.(event.pointerId) } catch { /* the touch ended */ }
    }
    current.dx = dx
    show(dx, current.width)
  }

  const end = (event: PointerEvent<HTMLDivElement>, cancelled: boolean) => {
    if (event.pointerType !== 'mouse') release()
    const current = touch.current
    if (!current || current.id !== event.pointerId) return
    clearHold()
    touch.current = null
    if (current.axis !== 'horizontal') return
    // A click that follows a swipe must not open the notification the swipe was acting on.
    window.setTimeout(() => { suppressClick.current = false }, 300)
    const direction = cancelled ? null : resolveRelease(current.dx, current.width)
    if (direction && available(direction)) commit(direction)
    else springBack()
  }

  return (
    <li ref={row} className={['swipe-row', className].filter(Boolean).join(' ')} {...rest} onClickCapture={(event) => { if (suppressClick.current && !(event.target as Element).closest('[role="menu"]')) { event.preventDefault(); event.stopPropagation() } }}>
      {right && <div className="swipe-layer" data-side="start" aria-hidden="true">{right.icon}<span>{right.label}</span></div>}
      {left && <div className="swipe-layer" data-side="end" aria-hidden="true">{left.icon}<span>{left.label}</span></div>}
      <div ref={surface} className={['swipe-surface', surfaceClassName].filter(Boolean).join(' ')}
        onPointerDown={down} onPointerMove={move} onContextMenu={(event) => { if (onLongPress && lastType.current !== 'mouse') event.preventDefault() }}
        onPointerUp={(event) => end(event, false)} onPointerCancel={(event) => end(event, true)}>
        {children}
      </div>
    </li>
  )
}
