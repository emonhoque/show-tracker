'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import Image from 'next/image'
import { Download, Minus, Plus, RotateCcw, X } from 'lucide-react'
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog'
import { IconButton } from '@/components/ui/button'
import { useToast } from '@/components/ui/toast'
import { downloadFile } from '@/lib/download'
import {
  FIT, TAP_SLOP, ZOOM_STEP, isOnPicture, panView, pinchView, posterFileName, toggleZoom, wheelZoom, zoomAround, type Box, type Point, type View,
} from '@/lib/poster-zoom'
import './poster-viewer.css'

const DOUBLE_TAP_MS = 300
const DISMISS_DRAG = 120

interface PosterViewerProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  src: string
  title: string
  /** What the picture is, in the words of the viewer. A release cover belongs to its publisher, so it has no Download. */
  kind?: 'poster' | 'cover'
}

/**
 * The fullscreen poster or release cover (FT-0337): pinch or scroll to zoom, double-tap or double-click to jump in and out, drag to move a zoomed
 * poster, buttons and the + - 0 keys for a keyboard, Download for a poster. It closes with Escape, the close button,
 * a tap or click anywhere outside the picture, fitted or zoomed (FT-0367), or a long drag down from a fitted poster. A Dialog underneath, so focus is held, the page behind
 * stays still and focus returns to the poster that opened it. `touch-action: none` hands every gesture to the viewer.
 */
export function PosterViewer({ open, onOpenChange, src, title, kind = 'poster' }: PosterViewerProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        showCloseButton={false}
        data-zoom=""
        aria-describedby={undefined}
        className="show-poster-dialog top-0 left-0 h-[100dvh] w-screen translate-x-0 translate-y-0 overflow-hidden rounded-none [--ring:#fff] sm:max-w-none"
      >
        <DialogTitle className="sr-only">{title} {kind}</DialogTitle>
        <DialogDescription className="sr-only">
          Fullscreen {kind}. Pinch or scroll to zoom, double-tap to zoom in and out, drag to move a zoomed {kind}. The plus, minus and zero keys zoom and reset. Tap outside the {kind} or press Escape to close.
        </DialogDescription>
        {/* Mounted only while open, so every opening starts fitted with nothing carried over. */}
        <Stage src={src} title={title} kind={kind} onClose={() => onOpenChange(false)} />
        <span className="status-bar-edge" aria-hidden="true" />
      </DialogContent>
    </Dialog>
  )
}

function Stage({ src, title, kind, onClose }: { src: string; title: string; kind: 'poster' | 'cover'; onClose: () => void }) {
  const { showToast } = useToast()
  const stage = useRef<HTMLDivElement>(null)
  const [view, setView] = useState<View>(FIT)
  const [dragging, setDragging] = useState(false)
  const [pull, setPull] = useState(0)
  const viewRef = useRef(view)
  const pointers = useRef(new Map<number, Point>())
  const gesture = useRef<{ view: View; mid: Point; gap: number } | null>(null)
  const tap = useRef<{ at: number; point: Point } | null>(null)
  const moved = useRef(0)
  const startedOnPoster = useRef(false)
  /** More than one finger has been down since the first: a pinch, however still, is never a tap. */
  const pinched = useRef(false)
  const closeOnClick = useRef(false)
  const [overPoster, setOverPoster] = useState(false)
  const onPoster = (event: { clientX: number; clientY: number }) => isOnPicture(stage.current?.querySelector('img'), event.clientX, event.clientY)

  const apply = useCallback((next: View) => { viewRef.current = next; setView(next) }, [])
  const box = (): Box => { const r = stage.current?.getBoundingClientRect(); return { width: r?.width ?? 1, height: r?.height ?? 1 } }
  /** A pointer position measured from the centre of the stage, the origin the maths uses. */
  const local = (event: { clientX: number; clientY: number }): Point => {
    const r = stage.current!.getBoundingClientRect()
    return { x: event.clientX - r.left - r.width / 2, y: event.clientY - r.top - r.height / 2 }
  }
  const zoomBy = (factor: number) => apply(zoomAround(viewRef.current, viewRef.current.scale * factor, { x: 0, y: 0 }, box()))

  // The wheel needs a non-passive listener to keep the page from scrolling under a zoom.
  useEffect(() => {
    const node = stage.current
    if (!node) return
    const onWheel = (event: WheelEvent) => {
      event.preventDefault()
      const r = node.getBoundingClientRect()
      apply(wheelZoom(viewRef.current, event.deltaMode === 1 ? event.deltaY * 16 : event.deltaY,
        { x: event.clientX - r.left - r.width / 2, y: event.clientY - r.top - r.height / 2 }, { width: r.width, height: r.height }))
    }
    node.addEventListener('wheel', onWheel, { passive: false })
    return () => node.removeEventListener('wheel', onWheel)
  }, [apply])

  const onPointerDown = (event: React.PointerEvent) => {
    stage.current?.setPointerCapture(event.pointerId)
    if (pointers.current.size === 0) { pinched.current = false; startedOnPoster.current = onPoster(event) } else pinched.current = true
    closeOnClick.current = false
    pointers.current.set(event.pointerId, local(event))
    moved.current = 0
    if (pointers.current.size === 2) {
      const [a, b] = [...pointers.current.values()]
      gesture.current = { view: viewRef.current, mid: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, gap: Math.hypot(a.x - b.x, a.y - b.y) }
    }
    setDragging(true)
  }

  const onPointerMove = (event: React.PointerEvent) => {
    const previous = pointers.current.get(event.pointerId)
    if (!previous) { if (event.pointerType === 'mouse') setOverPoster(onPoster(event)); return }
    const point = local(event)
    pointers.current.set(event.pointerId, point)
    moved.current += Math.hypot(point.x - previous.x, point.y - previous.y)
    if (pointers.current.size >= 2 && gesture.current) {
      const [a, b] = [...pointers.current.values()]
      apply(pinchView(gesture.current.view, gesture.current.mid, gesture.current.gap, { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, Math.hypot(a.x - b.x, a.y - b.y), box()))
    } else if (viewRef.current.scale > 1) {
      apply(panView(viewRef.current, point.x - previous.x, point.y - previous.y, box()))
    } else {
      setPull(Math.max(0, point.y - previous.y + pull))
    }
  }

  const onPointerUp = (event: React.PointerEvent) => {
    pointers.current.delete(event.pointerId)
    if (pointers.current.size < 2) gesture.current = null
    if (pointers.current.size > 0) return
    setDragging(false)
    const dragged = pull
    setPull(0)
    if (pinched.current || event.type === 'pointercancel') return
    if (viewRef.current.scale === 1 && dragged > DISMISS_DRAG && moved.current > DISMISS_DRAG) { onClose(); return }
    if (moved.current > TAP_SLOP) return
    // A tap. Two close together on the poster zoom; one outside it closes, on the click that follows, so that click cannot land on
    // the page behind a viewer that is already gone.
    if (!startedOnPoster.current) { closeOnClick.current = event.button === 0; return }
    const point = local(event)
    const last = tap.current
    if (last && event.timeStamp - last.at < DOUBLE_TAP_MS && Math.hypot(point.x - last.point.x, point.y - last.point.y) < 40) {
      tap.current = null
      apply(toggleZoom(viewRef.current, point, box()))
    } else {
      tap.current = { at: event.timeStamp, point }
    }
  }

  const onKeyDown = (event: React.KeyboardEvent) => {
    if (event.key === '+' || event.key === '=') { event.preventDefault(); zoomBy(ZOOM_STEP) }
    else if (event.key === '-' || event.key === '_') { event.preventDefault(); zoomBy(1 / ZOOM_STEP) }
    else if (event.key === '0') { event.preventDefault(); apply(FIT) }
  }

  const save = async () => {
    try {
      const response = await fetch(src)
      if (!response.ok) throw new Error('download')
      const blob = await response.blob()
      downloadFile(blob, posterFileName(title, src, blob.type))
    } catch {
      // The artwork host did not allow a download from here: open the image itself, where the browser can save it.
      window.open(src, '_blank', 'noopener,noreferrer')
      showToast({ title: 'Opened the poster instead', description: 'Save the image from the new tab.', type: 'info', duration: 4000 })
    }
  }

  const control = 'text-white hover:bg-white/15 hover:text-white'
  const zoomed = view.scale > 1
  return (
    <div className="absolute inset-0" onKeyDown={onKeyDown}>
      <div
        ref={stage}
        data-slot="poster-viewer"
        className="absolute inset-0 touch-none select-none overflow-hidden"
        style={{ cursor: zoomed && dragging ? 'grabbing' : !overPoster ? 'default' : zoomed ? 'grab' : 'zoom-in' }}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
        onClick={() => { if (closeOnClick.current) { closeOnClick.current = false; onClose() } }}
      >
        <div
          className="absolute inset-4 will-change-transform sm:inset-10"
          style={{
            transform: `translate(${view.x}px, ${view.y + pull}px) scale(${view.scale})`,
            opacity: pull ? Math.max(0.4, 1 - pull / 400) : 1,
            transition: dragging ? 'none' : 'transform 160ms ease-out, opacity 160ms ease-out',
          }}
        >
          <Image src={src} alt={`${title} ${kind}`} fill sizes="100vw" draggable={false} priority className="pointer-events-none object-contain" />
        </div>
      </div>
      <div className="pointer-events-none absolute inset-x-0 top-0 flex justify-end p-[max(0.75rem,env(safe-area-inset-top,0px))] pe-[max(0.75rem,env(safe-area-inset-right,0px))]">
        <DialogClose asChild>
          <IconButton label={`Close ${kind}`} className={`pointer-events-auto rounded-full bg-black/50 ${control}`}><X /></IconButton>
        </DialogClose>
      </div>
      <div className="pointer-events-none absolute inset-x-0 bottom-0 flex justify-center p-[max(0.75rem,env(safe-area-inset-bottom,0px))]">
        <div role="toolbar" aria-label={kind === 'poster' ? 'Poster zoom and download' : 'Cover zoom'} className="pointer-events-auto flex items-center gap-1 rounded-full bg-black/60 p-1">
          <IconButton label="Zoom out" disabled={!zoomed} onClick={() => zoomBy(1 / ZOOM_STEP)} className={`rounded-full ${control}`}><Minus /></IconButton>
          <IconButton label="Fit to screen" disabled={!zoomed} onClick={() => apply(FIT)} className={`rounded-full ${control}`}><RotateCcw /></IconButton>
          <IconButton label="Zoom in" onClick={() => zoomBy(ZOOM_STEP)} className={`rounded-full ${control}`}><Plus /></IconButton>
          {kind === 'poster' && <IconButton label="Download poster" onClick={() => void save()} className={`rounded-full ${control}`}><Download /></IconButton>}
        </div>
      </div>
    </div>
  )
}
