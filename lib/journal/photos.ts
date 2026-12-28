import { checkPickedImage, ImageUploadError, shrinkImage, uploadErrorMessage, type ShrinkLimits } from '@/lib/image-upload-client'
import { decodeImage, type DecodedImage } from '@/lib/image-decode'
import { readImageInfo } from '@/lib/image-file'
import { MAX_IMAGE_PIXELS, MAX_IMAGE_SIDE } from '@/lib/image-limits'
import { LIMITS } from './document'
import { canvasOf, cover, penOf, type Picture } from './draw/canvas'
import type { StoredPhoto } from './drafts'

// Photos on the way to a card. A chosen file is made smaller at once, upright and without its hidden data; the original is not kept. The bytes
// stay in memory while a card is open. Only photos that lie on the card are held as pictures, the others as a small square: a phone has not
// enough memory for twenty decoded photos.

/** Up to 2048 px. What is still above 800 KB is written again a little smaller; the server takes 1 MB at the most. */
const PHOTO: ShrinkLimits = { maxBytes: 800 * 1024, steps: [[2048, 0.8], [2048, 0.7], [1600, 0.72], [1600, 0.6], [1280, 0.6]], transparency: 'white' }
const THUMB = 220

export async function smallPhoto(bytes: Uint8Array): Promise<StoredPhoto> {
  const info = readImageInfo(bytes)
  if (!info?.width || !info.height) throw new ImageUploadError('unreadable')
  if (info.width > MAX_IMAGE_SIDE || info.height > MAX_IMAGE_SIDE || info.width * info.height > MAX_IMAGE_PIXELS) throw new ImageUploadError('too-many-pixels')
  const { bytes: small } = await shrinkImage(bytes, PHOTO), size = readImageInfo(small)
  if (!size?.width || !size.height) throw new ImageUploadError('processing-failed')
  return { bytes: small.buffer as ArrayBuffer, w: size.width, h: size.height }
}

/** The chosen files as photos, one after the other. A file that cannot be used is named in `problem`; the others are taken. */
export async function readPicked(files: readonly File[], each: (photo: StoredPhoto) => void): Promise<{ taken: number; problem: string | null }> {
  let taken = 0, problem = files.length > LIMITS.picked ? `The first ${LIMITS.picked} photos were taken.` : null
  for (const file of files.slice(0, LIMITS.picked)) {
    try {
      const refused = checkPickedImage(file)
      if (refused) { problem = refused; continue }
      each(await smallPhoto(new Uint8Array(await file.arrayBuffer())))
      taken++
    } catch (error) { problem = uploadErrorMessage(error) }
  }
  return { taken, problem }
}

/** The show's poster as a photo, or null when it cannot be had. It comes through the application's own address, so a card with it can be saved. */
export async function readPoster(url: string): Promise<StoredPhoto | null> {
  try {
    const response = await fetch(`/api/image-proxy?url=${encodeURIComponent(url)}`, { signal: AbortSignal.timeout(15_000) })
    return response.ok ? await smallPhoto(new Uint8Array(await response.arrayBuffer())) : null
  } catch { return null }
}

/** The photos of one open card: their bytes, the pictures drawn from them and the small squares for the lists. */
export class Pictures {
  readonly photos = new Map<string, StoredPhoto>()
  private readonly open = new Map<string, DecodedImage>()
  private readonly squares = new Map<string, HTMLCanvasElement>()
  private readonly opening = new Map<string, Promise<void>>()
  private closed = false

  add(id: string, photo: StoredPhoto) { this.photos.set(id, photo) }
  readonly get = (id: string): Picture | null => (this.open.get(id)?.source as Picture | undefined) ?? null
  readonly thumb = (id: string): HTMLCanvasElement | null => this.squares.get(id) ?? null
  sizeOf(id: string): [number, number] | null { const photo = this.photos.get(id); return photo ? [photo.w, photo.h] : null }

  /** Opens these photos. One that cannot be read stays missing: its place is shown empty. */
  async show(ids: readonly string[]): Promise<void> { await Promise.all(ids.map((id) => this.decode(id))) }

  /** Opens a photo for its small square alone. */
  async squareOf(id: string): Promise<void> {
    if (this.squares.has(id)) return
    const kept = this.open.has(id)
    await this.decode(id)
    if (!kept) this.close(id)
  }

  private decode(id: string): Promise<void> {
    if (this.open.has(id)) return Promise.resolve()
    const running = this.opening.get(id)
    if (running) return running
    const photo = this.photos.get(id)
    if (!photo) return Promise.resolve()
    const work = decodeImage(new Uint8Array(photo.bytes), 'image/jpeg').then(async (image) => {
      // Decoded now and not in the middle of the first movement.
      if (image.source instanceof HTMLImageElement) await image.source.decode().catch(() => {})
      if (this.closed) { image.release(); return }
      this.open.set(id, image)
      if (!this.squares.has(id)) { const square = canvasOf(THUMB, THUMB); cover(penOf(square), image.source as Picture, 0, 0, THUMB, THUMB); this.squares.set(id, square) }
    }).catch(() => {}).finally(() => this.opening.delete(id))
    this.opening.set(id, work)
    return work
  }

  private close(id: string) { this.open.get(id)?.release(); this.open.delete(id) }
  /** Frees the pictures of all photos but these. */
  keepOnly(ids: readonly string[]) { const wanted = new Set(ids); for (const id of [...this.open.keys()]) if (!wanted.has(id)) this.close(id) }
  /** The same photo under another number. */
  rename(from: string, to: string) {
    const photo = this.photos.get(from), image = this.open.get(from), square = this.squares.get(from)
    if (photo) this.photos.set(to, photo)
    if (image) { this.open.set(to, image); this.open.delete(from) }
    if (square) this.squares.set(to, square)
  }
  end() { this.closed = true; for (const id of [...this.open.keys()]) this.close(id); this.squares.clear() }
}
