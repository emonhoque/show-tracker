// What a picture file says about itself in its first bytes, read without opening the picture. The one check of a file's
// signature and the one reader of type, pixel size and animation, for the browser and the server. No limits live here: each
// kind of picture keeps its own (lib/image-limits.ts, lib/show-import/limits.ts, lib/profile-photo.server.ts).
import { imageExtensionFor } from '@/lib/image-upload'

export type ImageFileType = 'image/jpeg' | 'image/png' | 'image/webp'

export interface ImageInfo { type: ImageFileType; width: number; height: number; animated: boolean }

const ascii = (bytes: Uint8Array, from: number, to: number) => String.fromCharCode(...bytes.subarray(from, to))
const startsWith = (bytes: Uint8Array, signature: readonly number[]) => signature.every((byte, index) => bytes[index] === byte)

/** Whether the leading bytes (12 are enough) are those of the declared type. */
export function matchesImageSignature(head: Uint8Array, type: string): boolean {
  switch (imageExtensionFor(type)) {
    case 'jpg': return startsWith(head, [0xff, 0xd8, 0xff])
    case 'png': return startsWith(head, [137, 80, 78, 71, 13, 10, 26, 10])
    case 'webp': return ascii(head, 0, 4) === 'RIFF' && ascii(head, 8, 12) === 'WEBP'
    default: return false
  }
}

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
