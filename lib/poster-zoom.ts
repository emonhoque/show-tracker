// The maths of the fullscreen poster viewer (FT-0337): a view is a scale and a pan, both measured from the centre of the viewer.
// Pure, so pinch, double-tap, wheel and keyboard zoom are tested without a browser.

export interface View { scale: number; x: number; y: number }
export interface Box { width: number; height: number }
export interface Point { x: number; y: number }

export const MIN_SCALE = 1
export const MAX_SCALE = 5
/** What a double tap, a double click or the zoom button goes to. */
export const DOUBLE_TAP_SCALE = 2.5
/** A step of the zoom buttons and the + and - keys. */
export const ZOOM_STEP = 1.5
export const FIT: View = { scale: 1, x: 0, y: 0 }

const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value))

/** The view kept inside its bounds: a fitted poster never moves, a zoomed one never pans past its own edge. */
export function clampView(view: View, box: Box): View {
  const scale = clamp(view.scale, MIN_SCALE, MAX_SCALE)
  if (scale === MIN_SCALE) return FIT
  const reachX = ((scale - 1) * box.width) / 2
  const reachY = ((scale - 1) * box.height) / 2
  return { scale, x: clamp(view.x, -reachX, reachX), y: clamp(view.y, -reachY, reachY) }
}

/** `scale` reached around `point` (measured from the centre), so the spot under the finger or cursor stays where it is. */
export function zoomAround(view: View, scale: number, point: Point, box: Box): View {
  const next = clamp(scale, MIN_SCALE, MAX_SCALE)
  const ratio = next / view.scale
  return clampView({ scale: next, x: point.x - (point.x - view.x) * ratio, y: point.y - (point.y - view.y) * ratio }, box)
}

/** A double tap: back to fit from any zoom, otherwise in to DOUBLE_TAP_SCALE at the tapped spot. */
export const toggleZoom = (view: View, point: Point, box: Box): View =>
  view.scale > MIN_SCALE ? FIT : zoomAround(view, DOUBLE_TAP_SCALE, point, box)

/** A pinch: the view the gesture started from, scaled by how far the fingers have moved apart and carried with their midpoint. */
export function pinchView(start: View, startMid: Point, startGap: number, mid: Point, gap: number, box: Box): View {
  if (startGap <= 0) return clampView(start, box)
  const scale = clamp(start.scale * (gap / startGap), MIN_SCALE, MAX_SCALE)
  const ratio = scale / start.scale
  return clampView({ scale, x: mid.x - (startMid.x - start.x) * ratio, y: mid.y - (startMid.y - start.y) * ratio }, box)
}

/** A wheel notch (negative `deltaY` is away from the user): a smooth step in or out around the cursor. */
export const wheelZoom = (view: View, deltaY: number, point: Point, box: Box): View =>
  zoomAround(view, view.scale * Math.exp(-clamp(deltaY, -120, 120) * 0.0025), point, box)

/** A drag with one finger or the mouse moves a zoomed poster; a fitted one stays put (the caller treats a long downward drag as dismissal). */
export const panView = (view: View, dx: number, dy: number, box: Box): View => clampView({ ...view, x: view.x + dx, y: view.y + dy }, box)

/**
 * Whether a point is on the picture itself, not on the empty space of the box it is fitted into (`object-fit: contain`): that space
 * looks like the backdrop, so a tap there closes (FT-0367). A picture that has not loaded yet counts as its whole box.
 */
export function isOnPicture(image: HTMLImageElement | null | undefined, clientX: number, clientY: number): boolean {
  if (!image) return false
  const box = image.getBoundingClientRect()
  const fit = image.naturalWidth && image.naturalHeight ? Math.min(box.width / image.naturalWidth, box.height / image.naturalHeight) : 0
  const width = fit ? image.naturalWidth * fit : box.width
  const height = fit ? image.naturalHeight * fit : box.height
  return Math.abs(clientX - (box.left + box.width / 2)) <= width / 2 && Math.abs(clientY - (box.top + box.height / 2)) <= height / 2
}

/** How far a press may wander and still be a tap or a click, in pixels. */
export const TAP_SLOP = 12

/** A file name for the downloaded artwork: the show's title, then "poster" and the image's own extension. */
export function posterFileName(title: string, src: string, mime?: string): string {
  const base = title.normalize('NFKD').replace(/\p{M}+/gu, '').replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-+|-+$/g, '').toLowerCase().slice(0, 60) || 'show'
  const fromMime = mime?.match(/^image\/(jpeg|png|webp|gif|avif|svg\+xml)$/)?.[1]
  const fromSrc = src.split(/[?#]/)[0].match(/\.(jpe?g|png|webp|gif|avif|svg)$/i)?.[1]?.toLowerCase()
  const ext = (fromMime ?? fromSrc ?? 'jpg').replace('jpeg', 'jpg').replace('svg+xml', 'svg')
  return `${base}-poster.${ext}`
}
