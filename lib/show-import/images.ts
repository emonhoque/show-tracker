// MAINT-17: poster checks that need no decoding. Reads the type from the leading bytes and the pixel size from the
// image header (JPEG SOF, PNG IHDR, WebP VP8/VP8L/VP8X), and refuses animation. The browser uses it for the review;
// the server decodes every uploaded poster with sharp regardless (lib/show-import/posters.server.ts).
import { IMPORT_LIMITS } from '@/lib/show-import/contract'

export type PosterType = 'image/jpeg' | 'image/png' | 'image/webp'

export interface ImageInfo { type: PosterType; width: number; height: number; animated: boolean }

const ascii = (bytes: Uint8Array, from: number, to: number) => String.fromCharCode(...bytes.subarray(from, to))

/** The type, size and animation flag from the header, or null when the bytes are not a readable JPEG, PNG or WebP. */
export function readImageInfo(bytes: Uint8Array): ImageInfo | null {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  if (bytes.length >= 33 && view.getUint32(0) === 0x89504e47 && view.getUint32(4) === 0x0d0a1a0a && ascii(bytes, 12, 16) === 'IHDR') {
    // An acTL chunk before the first IDAT marks an animated PNG.
    let animated = false
    for (let at = 8; at + 8 <= bytes.length;) {
      const length = view.getUint32(at)
      const type = ascii(bytes, at + 4, at + 8)
      if (type === 'acTL') { animated = true; break }
      if (type === 'IDAT' || length > bytes.length) break
      at += 12 + length
    }
    return { type: 'image/png', width: view.getUint32(16), height: view.getUint32(20), animated }
  }
  if (bytes.length >= 4 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    for (let at = 2; at + 9 < bytes.length;) {
      if (bytes[at] !== 0xff) return null
      const marker = bytes[at + 1]
      if (marker === 0xff) { at++; continue }
      if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) { at += 2; continue }
      const length = view.getUint16(at + 2)
      if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
        return { type: 'image/jpeg', height: view.getUint16(at + 5), width: view.getUint16(at + 7), animated: false }
      }
      if (marker === 0xd9 || marker === 0xda || length < 2) return null
      at += 2 + length
    }
    return null
  }
  if (bytes.length >= 30 && ascii(bytes, 0, 4) === 'RIFF' && ascii(bytes, 8, 12) === 'WEBP') {
    const chunk = ascii(bytes, 12, 16)
    if (chunk === 'VP8 ' && bytes[23] === 0x9d && bytes[24] === 0x01 && bytes[25] === 0x2a) {
      return { type: 'image/webp', width: view.getUint16(26, true) & 0x3fff, height: view.getUint16(28, true) & 0x3fff, animated: false }
    }
    if (chunk === 'VP8L' && bytes[20] === 0x2f) {
      const b = view.getUint32(21, true)
      return { type: 'image/webp', width: (b & 0x3fff) + 1, height: ((b >>> 14) & 0x3fff) + 1, animated: false }
    }
    if (chunk === 'VP8X') {
      const width = 1 + (bytes[24] | (bytes[25] << 8) | (bytes[26] << 16))
      const height = 1 + (bytes[27] | (bytes[28] << 8) | (bytes[29] << 16))
      return { type: 'image/webp', width, height, animated: (bytes[20] & 0x02) !== 0 }
    }
  }
  return null
}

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
