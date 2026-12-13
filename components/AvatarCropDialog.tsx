'use client'

// Profile photo editor (FC-048, QA-005): after a photo is picked, the member positions it in the circle it will be shown
// in (drag or arrow keys, zoom with the slider, a pinch or the wheel, rotate in quarter turns), then confirms or
// cancels. Only the small square result is passed on (lib/avatar-crop.ts); the original never leaves the browser.
import { useCallback, useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react'
import { RotateCcw, RotateCw, ZoomIn, ZoomOut } from 'lucide-react'
import { Alert } from '@/components/ui/alert'
import { Button, IconButton } from '@/components/ui/button'
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Spinner } from '@/components/ui/spinner'
import {
  AvatarImageError, clampCrop, decodeAvatarSource, drawCrop, INITIAL_CROP, MAX_ZOOM, MIN_ZOOM, renderAvatar,
  type CropState, type Rotation,
} from '@/lib/avatar-crop'
import './avatar-crop.css'

/** The editing surface's own resolution; it is shown at up to 18rem. */
const STAGE_PIXELS = 576

type Source = HTMLCanvasElement

export function AvatarCropDialog({ file, onCancel, onConfirm, decode = decodeAvatarSource, render = renderAvatar }: {
  /** The picked photo; the dialog is open while it is set. */
  file: File | null
  onCancel: () => void
  onConfirm: (file: File) => void
  /** The UI Kit and tests can supply their own decoding and output. */
  decode?: (file: File) => Promise<Source>
  render?: (source: Source, state: CropState) => Promise<File>
}) {
  return (
    <Dialog open={file !== null} onOpenChange={(open) => { if (!open) onCancel() }}>
      <DialogContent size="form" className="avatar-crop-dialog">
        {file && <CropEditor key={`${file.name}:${file.size}:${file.lastModified}`} file={file} onCancel={onCancel} onConfirm={onConfirm} decode={decode} render={render} />}
      </DialogContent>
    </Dialog>
  )
}

function CropEditor({ file, onCancel, onConfirm, decode, render }: {
  file: File
  onCancel: () => void
  onConfirm: (file: File) => void
  decode: (file: File) => Promise<Source>
  render: (source: Source, state: CropState) => Promise<File>
}) {
  const [source, setSource] = useState<Source | null>(null)
  const [error, setError] = useState('')
  const [crop, setCropState] = useState<CropState>(INITIAL_CROP)
  const [working, setWorking] = useState(false)
  const canvas = useRef<HTMLCanvasElement>(null)
  const stage = useRef<HTMLDivElement>(null)
  const pointers = useRef(new Map<number, { x: number; y: number }>())
  const pinch = useRef<{ distance: number; zoom: number } | null>(null)

  useEffect(() => {
    let live = true
    decode(file).then(
      (decoded) => { if (live) setSource(decoded) },
      (cause) => { if (live) setError(cause instanceof AvatarImageError ? cause.message : 'That image could not be read. Try a different image.') },
    )
    return () => { live = false }
  }, [file, decode])

  const setCrop = useCallback((change: (current: CropState) => CropState) => {
    setCropState((current) => (source ? clampCrop(source.width, source.height, change(current)) : current))
  }, [source])

  // The visible surface is drawn by the same function as the uploaded image, so the circle shows exactly what is saved.
  useEffect(() => {
    const context = canvas.current?.getContext('2d')
    if (source && context) drawCrop(context, source, crop, STAGE_PIXELS)
  }, [source, crop])

  // A wheel zooms the photo, not the page (a passive React listener could not prevent the scroll).
  useEffect(() => {
    const node = stage.current
    if (!node) return
    const onWheel = (event: WheelEvent) => {
      event.preventDefault()
      setCrop((current) => ({ ...current, zoom: current.zoom * Math.exp(-event.deltaY * 0.0015) }))
    }
    node.addEventListener('wheel', onWheel, { passive: false })
    return () => node.removeEventListener('wheel', onWheel)
  }, [setCrop, source])

  const side = () => stage.current?.getBoundingClientRect().width || 1
  const spread = () => {
    const [a, b] = [...pointers.current.values()]
    return Math.hypot(a.x - b.x, a.y - b.y) || 1
  }
  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    event.currentTarget.setPointerCapture?.(event.pointerId)
    pointers.current.set(event.pointerId, { x: event.clientX, y: event.clientY })
    if (pointers.current.size === 2) pinch.current = { distance: spread(), zoom: crop.zoom }
  }
  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const before = pointers.current.get(event.pointerId)
    if (!before) return
    pointers.current.set(event.pointerId, { x: event.clientX, y: event.clientY })
    if (pointers.current.size >= 2 && pinch.current) {
      const { distance, zoom } = pinch.current
      setCrop((current) => ({ ...current, zoom: zoom * (spread() / distance) }))
    } else {
      const size = side()
      const dx = (event.clientX - before.x) / size
      const dy = (event.clientY - before.y) / size
      setCrop((current) => ({ ...current, x: current.x + dx, y: current.y + dy }))
    }
  }
  const onPointerEnd = (event: PointerEvent<HTMLDivElement>) => {
    pointers.current.delete(event.pointerId)
    if (pointers.current.size < 2) pinch.current = null
  }
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const step = event.shiftKey ? 0.1 : 0.02
    const moves: Record<string, (current: CropState) => CropState> = {
      ArrowLeft: (current) => ({ ...current, x: current.x - step }),
      ArrowRight: (current) => ({ ...current, x: current.x + step }),
      ArrowUp: (current) => ({ ...current, y: current.y - step }),
      ArrowDown: (current) => ({ ...current, y: current.y + step }),
      '+': (current) => ({ ...current, zoom: current.zoom + 0.1 }),
      '=': (current) => ({ ...current, zoom: current.zoom + 0.1 }),
      '-': (current) => ({ ...current, zoom: current.zoom - 0.1 }),
    }
    const move = moves[event.key]
    if (!move) return
    event.preventDefault()
    setCrop(move)
  }
  const rotate = (by: 90 | -90) => setCrop((current) => {
    const rotation = (((current.rotation + by) % 360) + 360) % 360 as Rotation
    // Quarter turns keep the centre point where it was, turned with the photo.
    const [x, y] = by === 90 ? [-current.y, current.x] : [current.y, -current.x]
    return { ...current, rotation, x, y }
  })

  const confirm = async () => {
    if (!source) return
    setWorking(true)
    setError('')
    try {
      onConfirm(await render(source, crop))
    } catch (cause) {
      setError(cause instanceof AvatarImageError ? cause.message : 'Your browser could not prepare that image. Try a different browser.')
    } finally {
      setWorking(false)
    }
  }

  return (
    <>
      <DialogHeader>
        <DialogTitle>Adjust your photo</DialogTitle>
        <DialogDescription>Drag to position it in the circle, then zoom or rotate if you like.</DialogDescription>
      </DialogHeader>
      <DialogBody className="grid content-start gap-4">
        <div
          ref={stage}
          className="avatar-crop-stage"
          role="group"
          aria-roledescription="photo position"
          aria-label="Photo position. Use the arrow keys to move the photo and plus or minus to zoom."
          tabIndex={source ? 0 : -1}
          aria-busy={!source && !error}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerEnd}
          onPointerCancel={onPointerEnd}
          onKeyDown={onKeyDown}
        >
          <canvas ref={canvas} width={STAGE_PIXELS} height={STAGE_PIXELS} aria-hidden="true" />
          <span className="avatar-crop-ring" aria-hidden="true" />
          {!source && !error && <span className="avatar-crop-loading"><Spinner /><span>Preparing your photo…</span></span>}
        </div>
        <div className="avatar-crop-controls">
          <IconButton type="button" label="Zoom out" variant="outline" disabled={!source || crop.zoom <= MIN_ZOOM}
            onClick={() => setCrop((current) => ({ ...current, zoom: current.zoom - 0.25 }))}><ZoomOut aria-hidden="true" /></IconButton>
          <label className="avatar-crop-zoom">
            <span className="sr-only">Zoom</span>
            <input type="range" min={MIN_ZOOM} max={MAX_ZOOM} step={0.01} value={crop.zoom} disabled={!source}
              aria-valuetext={`${Math.round(crop.zoom * 100)} percent`}
              onChange={(event) => { const zoom = Number(event.currentTarget.value); setCrop((current) => ({ ...current, zoom })) }} />
          </label>
          <IconButton type="button" label="Zoom in" variant="outline" disabled={!source || crop.zoom >= MAX_ZOOM}
            onClick={() => setCrop((current) => ({ ...current, zoom: current.zoom + 0.25 }))}><ZoomIn aria-hidden="true" /></IconButton>
        </div>
        <div className="avatar-crop-controls">
          <Button type="button" variant="outline" disabled={!source} onClick={() => rotate(-90)}><RotateCcw aria-hidden="true" />Rotate left</Button>
          <Button type="button" variant="outline" disabled={!source} onClick={() => rotate(90)}><RotateCw aria-hidden="true" />Rotate right</Button>
        </div>
        {error && <Alert tone="danger">{error}</Alert>}
      </DialogBody>
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onCancel}>Cancel</Button>
        <Button type="button" onClick={() => void confirm()} disabled={!source} loading={working}>Use photo</Button>
      </DialogFooter>
    </>
  )
}
