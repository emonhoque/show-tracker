// Profile photo preparation in the browser (FC-048, QA-005). A phone photo larger than the upload limit is no longer
// refused: it is decoded here (orientation applied), the member positions it in a circle (drag, zoom, rotate), and only
// a small square image is uploaded. The server still checks type, size and content and makes its own 384 px WebP
// (lib/profile-photo.server.ts); nothing here relaxes that. Pure geometry is separate from the browser calls so it can
// be tested without a canvas.

import { MAX_IMAGE_PIXELS, MAX_IMAGE_SIDE } from '@/lib/image-limits'
import { avatarMimeTypes, maxAvatarBytes } from '@/lib/profile-avatar'
import { readImageInfo } from '@/lib/show-import/images'

/** The largest original a member may pick: a full-resolution phone photo. It never leaves the browser. */
export const MAX_AVATAR_ORIGINAL_BYTES = 20 * 1024 * 1024
export const AVATAR_ORIGINAL_LIMIT_LABEL = '20 MB'
/** The side of the square image that is uploaded: above the server's 384 px, far below its byte limit. */
export const AVATAR_OUTPUT_SIZE = 512
/** The longest side kept in memory while editing; a larger photo is scaled down once, right after decoding. */
export const AVATAR_WORKING_SIDE = 2048
export const MIN_ZOOM = 1
export const MAX_ZOOM = 4

export type Rotation = 0 | 90 | 180 | 270

/** Where the photo sits in the square: zoom over the size that just covers it, and the photo centre's offset from the
 * square's centre as a fraction of the square's side. */
export interface CropState { rotation: Rotation; zoom: number; x: number; y: number }
export const INITIAL_CROP: CropState = { rotation: 0, zoom: 1, x: 0, y: 0 }

export type AvatarPickProblem = 'type' | 'size'

/** A problem with a freshly picked file, or null. Larger than the upload limit is fine: it is prepared here. */
export function checkAvatarPick(file: Pick<File, 'type' | 'size'>): AvatarPickProblem | null {
  const type = file.type === 'image/jpg' ? 'image/jpeg' : file.type
  if (!avatarMimeTypes.some((allowed) => allowed === type) || file.size === 0) return 'type'
  if (file.size > MAX_AVATAR_ORIGINAL_BYTES) return 'size'
  return null
}

/** Width and height once rotated. */
export function rotatedSize(width: number, height: number, rotation: Rotation) {
  return rotation % 180 === 0 ? { width, height } : { width: height, height: width }
}

/** Scale (square side = 1) at which the rotated photo is drawn. */
export function coverScale(width: number, height: number, state: CropState) {
  const size = rotatedSize(width, height, state.rotation)
  return state.zoom / Math.min(size.width, size.height)
}

const clamp = (value: number, limit: number) => Math.max(-limit, Math.min(limit, value))

/** The state with zoom in range and the photo always covering the square (no empty corner in the circle's box). */
export function clampCrop(width: number, height: number, state: CropState): CropState {
  const zoom = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, Number.isFinite(state.zoom) ? state.zoom : 1))
  const next = { ...state, zoom }
  const scale = coverScale(width, height, next)
  const size = rotatedSize(width, height, state.rotation)
  return {
    ...next,
    x: clamp(state.x, Math.max(0, (size.width * scale - 1) / 2)),
    y: clamp(state.y, Math.max(0, (size.height * scale - 1) / 2)),
  }
}

/** Draws the photo into a square of `side` pixels exactly as positioned. */
export function drawCrop(context: CanvasRenderingContext2D, source: CanvasImageSource & { width: number; height: number }, state: CropState, side: number) {
  const scale = coverScale(source.width, source.height, state) * side
  context.save()
  context.clearRect(0, 0, side, side)
  context.translate(side / 2 + state.x * side, side / 2 + state.y * side)
  context.rotate((state.rotation * Math.PI) / 180)
  context.scale(scale, scale)
  context.imageSmoothingEnabled = true
  context.imageSmoothingQuality = 'high'
  context.drawImage(source, -source.width / 2, -source.height / 2)
  context.restore()
}

export class AvatarImageError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'AvatarImageError'
  }
}

/**
 * Decodes a picked photo with its orientation applied, refusing animated images and pixel counts beyond the shared
 * limits, and returns a working canvas no larger than AVATAR_WORKING_SIDE (the full decode is released at once).
 */
export async function decodeAvatarSource(file: File): Promise<HTMLCanvasElement> {
  let bytes: Uint8Array
  try { bytes = new Uint8Array(await file.arrayBuffer()) } catch { throw new AvatarImageError('That image could not be read. Try a different image.') }
  const info = readImageInfo(bytes)
  if (!info || !info.width || !info.height) throw new AvatarImageError('That image could not be read. It may be damaged. Try a different image.')
  if (info.animated) throw new AvatarImageError('Animated images cannot be used as a profile photo. Choose a still image.')
  if (info.width > MAX_IMAGE_SIDE || info.height > MAX_IMAGE_SIDE || info.width * info.height > MAX_IMAGE_PIXELS) {
    throw new AvatarImageError('That image has too many pixels to prepare. Choose a smaller one.')
  }
  if (typeof createImageBitmap !== 'function') throw new AvatarImageError('Your browser could not prepare that image. Try a different browser.')
  let bitmap: ImageBitmap
  try {
    bitmap = await createImageBitmap(new Blob([bytes as BlobPart], { type: info.type }), { imageOrientation: 'from-image' })
  } catch {
    throw new AvatarImageError('That image could not be read. It may be damaged. Try a different image.')
  }
  try {
    const scale = Math.min(1, AVATAR_WORKING_SIDE / Math.max(bitmap.width, bitmap.height))
    const canvas = document.createElement('canvas')
    canvas.width = Math.max(1, Math.round(bitmap.width * scale))
    canvas.height = Math.max(1, Math.round(bitmap.height * scale))
    const context = canvas.getContext('2d')
    if (!context) throw new AvatarImageError('Your browser could not prepare that image. Try a different browser.')
    context.imageSmoothingQuality = 'high'
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
    return canvas
  } finally {
    bitmap.close()
  }
}

function toBlob(canvas: HTMLCanvasElement, type: string, quality: number): Promise<Blob | null> {
  return new Promise((resolve) => {
    try { canvas.toBlob(resolve, type, quality) } catch { resolve(null) }
  })
}

/**
 * The square image to upload: WebP where the browser writes it (transparency kept), otherwise JPEG on white. Always a
 * type the server accepts and far below its byte limit.
 */
export async function renderAvatar(source: HTMLCanvasElement, state: CropState, side = AVATAR_OUTPUT_SIZE): Promise<File> {
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = side
  const context = canvas.getContext('2d')
  if (!context) throw new AvatarImageError('Your browser could not prepare that image. Try a different browser.')
  drawCrop(context, source, state, side)
  try {
    const webp = await toBlob(canvas, 'image/webp', 0.9)
    if (webp && webp.type === 'image/webp' && webp.size <= maxAvatarBytes) return new File([webp], 'profile-photo.webp', { type: 'image/webp' })
    const flat = document.createElement('canvas')
    flat.width = flat.height = side
    const flatContext = flat.getContext('2d')!
    flatContext.fillStyle = '#ffffff'
    flatContext.fillRect(0, 0, side, side)
    flatContext.drawImage(canvas, 0, 0)
    const jpeg = await toBlob(flat, 'image/jpeg', 0.9)
    flat.width = flat.height = 0
    if (jpeg && jpeg.size <= maxAvatarBytes) return new File([jpeg], 'profile-photo.jpg', { type: 'image/jpeg' })
    throw new AvatarImageError('Your browser could not prepare that image. Try a different browser.')
  } finally {
    canvas.width = canvas.height = 0
  }
}
