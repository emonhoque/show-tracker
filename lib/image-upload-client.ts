// Browser side of poster and merchandise image uploads (Bundle 7B, WP-A). One implementation for every dialog.
//
//   checkPickedImage   at selection: supported type and the 20 MB original limit
//   prepareImageForUpload  an image already within the 4,000,000-byte budget is sent UNCHANGED; a larger one is decoded
//                      (orientation applied), scaled down keeping its proportions and re-encoded until it fits
//   shrinkImage        that decoding, scaling and re-encoding alone; Bulk Import calls it with its own limits
//   uploadImage        prepare, POST, and turn every failure into a short message that is safe to show
//
// Budget and byte definitions: lib/image-limits.ts. The server checks everything again; this is for the member's benefit.
import { canvasFile } from '@/lib/artwork/canvas'
import { isTrustedBlobUrl } from '@/lib/blob-store'
import { CREATE_KEY_HEADER } from '@/lib/create-once'
import {
  MAX_IMAGE_PIXELS, MAX_IMAGE_SIDE, MAX_ORIGINAL_IMAGE_BYTES, MAX_UPLOAD_IMAGE_BYTES,
  ORIGINAL_LIMIT_LABEL, UPLOAD_LIMIT_LABEL, UPLOAD_SERVER_MESSAGES,
} from '@/lib/image-limits'
import { decodeImage, type DecodedImage } from '@/lib/image-decode'
import { readImageInfo } from '@/lib/image-file'
import type { UploadKind } from '@/lib/blob-paths'

export type UploadErrorCode =
  | 'unsupported-type' | 'original-too-large' | 'unreadable' | 'too-many-pixels' | 'animated' | 'cannot-reduce' | 'processing-failed'
  | 'unauthorized' | 'forbidden' | 'too-large' | 'rate-limited' | 'server' | 'bad-reply' | 'network' | 'rejected'

const MESSAGES: Record<UploadErrorCode, string> = {
  'unsupported-type': 'Only JPEG, PNG and WebP images can be uploaded.',
  'original-too-large': `That image is larger than ${ORIGINAL_LIMIT_LABEL}. Choose a smaller one.`,
  'unreadable': 'That image could not be read. It may be damaged. Try a different image.',
  'too-many-pixels': 'That image has too many pixels to prepare. Choose a smaller one.',
  'animated': `Animated images over ${UPLOAD_LIMIT_LABEL} cannot be made smaller. Choose a still image.`,
  'cannot-reduce': `That image could not be made small enough to upload (${UPLOAD_LIMIT_LABEL} limit). Try a different image.`,
  'processing-failed': 'Your browser could not prepare that image. Try a smaller image or a different browser.',
  'unauthorized': 'Your session has ended. Sign in again, then retry.',
  'forbidden': 'You do not have permission to upload images.',
  'too-large': `The image is too large to upload (${UPLOAD_LIMIT_LABEL} maximum after resizing). Choose a smaller one.`,
  'rate-limited': 'Too many uploads. Wait a moment, then try again.',
  'server': 'The upload could not be completed right now. Try again in a moment.',
  'bad-reply': 'The upload finished, but the reply was not understood. Try again.',
  'network': 'The connection was lost. Check your connection and try again.',
  'rejected': 'That image could not be uploaded. Try a different image.',
}

/** Every failure of the upload workflow. `message` is always safe to show: it never carries a response body or an exception text. */
export class ImageUploadError extends Error {
  readonly code: UploadErrorCode
  constructor(code: UploadErrorCode, message?: string) {
    super(message ?? MESSAGES[code])
    this.name = 'ImageUploadError'
    this.code = code
  }
}

/** The text to show for anything thrown by this module (or, defensively, anything else). */
export function uploadErrorMessage(error: unknown): string {
  return error instanceof ImageUploadError ? error.message : MESSAGES['processing-failed']
}

const SUPPORTED_TYPES = ['image/jpeg', 'image/jpg', 'image/png', 'image/webp']

/** Problem with a freshly chosen file (type, 20 MB original limit), or null. */
export function checkPickedImage(file: Pick<File, 'type' | 'size'>): string | null {
  if (!SUPPORTED_TYPES.includes(file.type)) return MESSAGES['unsupported-type']
  if (file.size > MAX_ORIGINAL_IMAGE_BYTES) return MESSAGES['original-too-large']
  return null
}

// ---- Preparing the image ----------------------------------------------------------------------------------------------

export interface ShrinkLimits {
  /** The encoded image must fit in this. */
  maxBytes: number
  /** Longest edge and quality, tried in turn until it does. */
  steps: ReadonlyArray<readonly [edge: number, quality: number]>
  /** 'keep' writes a picture with transparent pixels as WebP or PNG; 'white' always writes a JPEG on white. */
  transparency: 'keep' | 'white'
}

const UPLOAD_LIMITS: ShrinkLimits = {
  maxBytes: MAX_UPLOAD_IMAGE_BYTES,
  steps: [[4096, 0.9], [3200, 0.85], [2560, 0.82], [2048, 0.8], [1600, 0.75], [1280, 0.7]],
  transparency: 'keep',
}
const STRIP_ROWS = 256

/** Whether the file's own header allows transparency (PNG colour type 4 or 6, or a tRNS chunk; WebP alpha flag). */
function mayHaveAlpha(bytes: Uint8Array, type: string): boolean {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  if (type === 'image/png') {
    if (bytes.length > 25 && (bytes[25] === 4 || bytes[25] === 6)) return true
    for (let at = 8; at + 8 <= bytes.length;) {
      const length = view.getUint32(at)
      const name = String.fromCharCode(...bytes.subarray(at + 4, at + 8))
      if (name === 'tRNS') return true
      if (name === 'IDAT' || length > bytes.length) return false
      at += 12 + length
    }
    return false
  }
  if (type === 'image/webp') {
    const chunk = String.fromCharCode(...bytes.subarray(12, 16))
    if (chunk === 'VP8X') return (bytes[20] & 0x10) !== 0
    if (chunk === 'VP8L') return bytes.length > 24 && ((view.getUint32(21, true) >>> 28) & 1) === 1
  }
  return false
}

/** True if any pixel of the canvas is not fully opaque. Reads in strips so memory stays bounded. */
function hasTransparentPixel(context: CanvasRenderingContext2D, width: number, height: number): boolean {
  for (let top = 0; top < height; top += STRIP_ROWS) {
    const data = context.getImageData(0, top, width, Math.min(STRIP_ROWS, height - top)).data
    for (let i = 3; i < data.length; i += 4) if (data[i] < 255) return true
  }
  return false
}

/**
 * The picture decoded with its orientation applied and written again as a smaller still image of an honest type. The caller
 * has checked the original against its own limits (size, pixels, animation). Throws only ImageUploadError: `unreadable`,
 * `processing-failed`, or `cannot-reduce` when no step fits.
 */
export async function shrinkImage(bytes: Uint8Array, limits: ShrinkLimits): Promise<{ bytes: Uint8Array; type: string }> {
  const info = readImageInfo(bytes)
  if (!info) throw new ImageUploadError('unreadable')
  const alphaCapable = limits.transparency === 'keep' && mayHaveAlpha(bytes, info.type)

  let image: DecodedImage
  try {
    image = await decodeImage(bytes, info.type)
  } catch {
    throw new ImageUploadError('unreadable')
  }
  const canvas = document.createElement('canvas')
  try {
    const context = canvas.getContext('2d', { willReadFrequently: alphaCapable })
    if (!context) throw new ImageUploadError('processing-failed')
    let transparent: boolean | null = alphaCapable ? null : false
    for (const [edge, quality] of limits.steps) {
      const scale = Math.min(1, edge / Math.max(image.width, image.height))
      canvas.width = Math.max(1, Math.round(image.width * scale))
      canvas.height = Math.max(1, Math.round(image.height * scale))
      context.clearRect(0, 0, canvas.width, canvas.height)
      if (transparent === false) {
        // Known opaque: JPEG has no alpha, so anything left transparent would turn black. Lay white underneath.
        context.fillStyle = '#fff'
        context.fillRect(0, 0, canvas.width, canvas.height)
      }
      context.imageSmoothingQuality = 'high'
      context.drawImage(image.source, 0, 0, canvas.width, canvas.height)
      if (transparent === null) transparent = hasTransparentPixel(context, canvas.width, canvas.height)
      let blob: Blob | null
      if (transparent) {
        // Keep the alpha channel. A browser that cannot write WebP answers with PNG, which the type check below reports honestly.
        blob = await canvasFile(canvas, 'image/webp', quality)
        if (blob && blob.type !== 'image/webp') blob = await canvasFile(canvas)
      } else {
        blob = await canvasFile(canvas, 'image/jpeg', quality)
      }
      if (blob && blob.size > 0 && blob.size <= limits.maxBytes && ['image/jpeg', 'image/png', 'image/webp'].includes(blob.type)) {
        return { bytes: new Uint8Array(await blob.arrayBuffer()), type: blob.type }
      }
    }
  } catch (error) {
    if (error instanceof ImageUploadError) throw error
    throw new ImageUploadError('processing-failed')
  } finally {
    canvas.width = canvas.height = 0
    image.release()
  }
  throw new ImageUploadError('cannot-reduce')
}

export interface PreparedImage { file: File; processed: boolean }

/**
 * The file to upload. An image within the upload budget is returned unchanged (same File, same bytes). Otherwise it is
 * decoded with its orientation applied and written again as a smaller still image of an honest type: JPEG when it has
 * no transparency, otherwise WebP or (where the browser cannot write WebP) PNG, so transparency survives.
 */
export async function prepareImageForUpload(file: File): Promise<PreparedImage> {
  const problem = checkPickedImage(file)
  if (problem) throw new ImageUploadError(file.size > MAX_ORIGINAL_IMAGE_BYTES ? 'original-too-large' : 'unsupported-type')
  if (file.size <= MAX_UPLOAD_IMAGE_BYTES) return { file, processed: false }

  if (typeof document === 'undefined') throw new ImageUploadError('processing-failed')
  let bytes: Uint8Array
  try { bytes = new Uint8Array(await file.arrayBuffer()) } catch { throw new ImageUploadError('unreadable') }
  const info = readImageInfo(bytes)
  if (!info || !info.width || !info.height) throw new ImageUploadError('unreadable')
  if (info.animated) throw new ImageUploadError('animated')
  if (info.width > MAX_IMAGE_SIDE || info.height > MAX_IMAGE_SIDE || info.width * info.height > MAX_IMAGE_PIXELS) {
    throw new ImageUploadError('too-many-pixels')
  }
  const { bytes: smaller, type } = await shrinkImage(bytes, UPLOAD_LIMITS)
  const extension = type === 'image/jpeg' ? 'jpg' : type.slice(6)
  return { file: new File([smaller as BlobPart], `image.${extension}`, { type }), processed: true }
}

// ---- Sending it -------------------------------------------------------------------------------------------------------

/** Where each kind is sent. The server decides the folder from the kind (lib/blob-paths.ts). */
const ROUTES: Record<UploadKind, string> = {
  poster: '/api/upload-poster', artist: '/api/upload-poster?kind=artist', venue: '/api/upload-poster?kind=venue', group: '/api/upload-poster?kind=group',
  festival: '/api/upload-poster?kind=festival', merch: '/api/upload-merch-image',
}
const KNOWN_SERVER_MESSAGES: ReadonlySet<string> = new Set(Object.values(UPLOAD_SERVER_MESSAGES))

function failureFor(status: number, serverMessage: unknown): ImageUploadError {
  if (status === 401) return new ImageUploadError('unauthorized')
  if (status === 403) return new ImageUploadError('forbidden')
  if (status === 413) return new ImageUploadError('too-large')
  if (status === 429) return new ImageUploadError('rate-limited', serverMessage === UPLOAD_SERVER_MESSAGES.tooMany ? serverMessage : undefined)
  if (status >= 500) return new ImageUploadError('server', serverMessage === UPLOAD_SERVER_MESSAGES.notCounted ? serverMessage : undefined)
  // Another refusal: our own route's validation messages are fixed strings and safe to show. Nothing else is.
  if (typeof serverMessage === 'string' && KNOWN_SERVER_MESSAGES.has(serverMessage)) return new ImageUploadError('rejected', serverMessage)
  return new ImageUploadError('rejected')
}

/**
 * The same image as bytes this page holds. iOS 26.5 and later can send an empty request for a file straight from the
 * photo picker, although the page can read it (WebKit bug 319985).
 */
async function inMemoryCopy(file: File): Promise<File> {
  let bytes: ArrayBuffer
  try { bytes = await file.arrayBuffer() } catch { throw new ImageUploadError('unreadable') }
  if (bytes.byteLength === 0 || bytes.byteLength !== file.size) throw new ImageUploadError('unreadable')
  return new File([bytes], file.name, { type: file.type })
}

/** Where a picked file was stored. Saving a form again after a failure uses that picture instead of sending and storing it a second time. */
const stored = new WeakMap<File, { kind: UploadKind; url: string }>()

/** The key each picked merchandise picture carries, the same whenever it is sent, so that the server stores it once (lib/upload-route.server.ts). */
const keys = new WeakMap<File, string>()

function uploadHeaders(kind: UploadKind, file: File): Record<string, string> | undefined {
  if (kind !== 'merch') return undefined
  const key = keys.get(file) ?? crypto.randomUUID?.()
  if (!key) return undefined // a browser without randomUUID: as it was before
  keys.set(file, key)
  return { [CREATE_KEY_HEADER]: key }
}

/**
 * Prepares and uploads one image; returns its stored URL. Throws only ImageUploadError (message safe to display).
 * `send` is injectable for tests.
 */
export async function uploadImage(kind: UploadKind, file: File, send: typeof fetch = fetch): Promise<string> {
  const before = stored.get(file)
  if (before?.kind === kind) return before.url
  // Whatever goes wrong while preparing, the member sees one of this module's fixed messages, never an exception text.
  let prepared: File
  try {
    prepared = await inMemoryCopy((await prepareImageForUpload(file)).file)
  } catch (error) {
    throw error instanceof ImageUploadError ? error : new ImageUploadError('processing-failed')
  }
  const body = new FormData()
  body.append('file', prepared)

  let response: Response
  try {
    response = await send(ROUTES[kind], { method: 'POST', body, headers: uploadHeaders(kind, file) })
  } catch {
    throw new ImageUploadError('network')
  }

  // The body may be JSON, plain text, HTML or empty (a platform 413 is not JSON). Read it as text, parse defensively.
  let parsed: unknown = null
  try { parsed = JSON.parse(await response.text()) } catch { parsed = null }
  const record = parsed && typeof parsed === 'object' ? parsed as Record<string, unknown> : null

  if (!response.ok) {
    const error = failureFor(response.status, record?.error)
    console.warn('Image upload refused', { status: response.status, code: error.code })
    throw error
  }
  const url = record?.url
  if (typeof url !== 'string' || !isTrustedBlobUrl(url)) {
    console.warn('Image upload reply not understood', { status: response.status })
    throw new ImageUploadError('bad-reply')
  }
  stored.set(file, { kind, url })
  return url
}
