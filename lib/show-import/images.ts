// MAINT-17: poster checks that need no decoding, on what the file's header says (lib/image-file.ts). The browser uses them for
// the review; the server decodes every uploaded poster with sharp regardless (lib/show-import/posters.server.ts).
import { readImageInfo, type ImageInfo } from '@/lib/image-file'
import { IMPORT_LIMITS } from '@/lib/show-import/limits'

/** Why a poster cannot be used, or null when its header is acceptable. */
export function posterProblem(bytes: Uint8Array, path: string): string | null {
  const info = readImageInfo(bytes)
  if (!info) return `${path} is not a readable JPEG, PNG or WebP image.`
  const extension = path.toLowerCase().split('.').pop()
  const expected = extension === 'png' ? 'image/png' : extension === 'webp' ? 'image/webp' : 'image/jpeg'
  if (info.type !== expected) return `${path} is named as ${extension?.toUpperCase()} but contains a ${info.type.slice(6).toUpperCase()} image.`
  if (info.animated) return `${path} is animated; posters must be still images.`
  if (!info.width || !info.height) return `${path} has no image size.`
  if (info.width > IMPORT_LIMITS.imageSide || info.height > IMPORT_LIMITS.imageSide || info.width * info.height > IMPORT_LIMITS.imagePixels) {
    return `${path} is ${info.width} × ${info.height} pixels; posters may be at most ${IMPORT_LIMITS.imageSide.toLocaleString('en-US')} pixels on a side and 50 megapixels.`
  }
  return null
}

/** Whether a poster must be scaled down in the browser before its upload request. */
export function needsDownscale(byteLength: number, info: Pick<ImageInfo, 'width' | 'height'>): boolean {
  return byteLength > IMPORT_LIMITS.uploadBytes || Math.max(info.width, info.height) > IMPORT_LIMITS.storedEdge
}

/** Lower-case hex SHA-256 of the bytes (Web Crypto, browser and Node). */
export async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes as BufferSource))
  return Array.from(digest, (b) => b.toString(16).padStart(2, '0')).join('')
}
