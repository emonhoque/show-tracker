/*
 * Takes the camera's data (place, time, device, owner, edit history) out of a JPEG, PNG or WebP file before it is stored in public
 * (DR-505). The picture is not decoded: the file's own parts are walked and those that describe it are left out, so no pixel changes.
 * Kept: what the picture needs to be drawn as before, which is its colour profile and its orientation (written back alone). Bytes
 * after the end of the picture (the extra pictures some phones append, with data of their own) are left out too.
 */

const ascii = (bytes: Uint8Array, from: number, length: number) => String.fromCharCode(...bytes.subarray(from, from + length))

function join(parts: Uint8Array[]): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0))
  let at = 0
  for (const part of parts) { out.set(part, at); at += part.length }
  return out
}

/** The orientation (1 to 8) in a TIFF block as EXIF holds it; 1 when it names none. */
function orientationOf(tiff: Uint8Array): number {
  if (tiff.length < 8) return 1
  const view = new DataView(tiff.buffer, tiff.byteOffset, tiff.byteLength)
  const little = ascii(tiff, 0, 2) === 'II'
  const directory = view.getUint32(4, little)
  if (directory + 2 > tiff.length) return 1
  const entries = view.getUint16(directory, little)
  for (let index = 0; index < entries; index++) {
    const at = directory + 2 + index * 12
    if (at + 12 > tiff.length) break
    if (view.getUint16(at, little) !== 0x0112) continue
    const value = view.getUint16(at + 8, little)
    return value >= 1 && value <= 8 ? value : 1
  }
  return 1
}

/** A TIFF block that says the orientation and nothing else. */
const orientationOnly = (orientation: number) => new Uint8Array([
  0x4d, 0x4d, 0x00, 0x2a, 0x00, 0x00, 0x00, 0x08, 0x00, 0x01,
  0x01, 0x12, 0x00, 0x03, 0x00, 0x00, 0x00, 0x01, 0x00, orientation, 0x00, 0x00,
  0x00, 0x00, 0x00, 0x00,
])

const EXIF_HEADER = 'Exif\0\0'

function jpeg(bytes: Uint8Array): Uint8Array<ArrayBuffer> | null {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const head: Uint8Array[] = []
  const rest: Uint8Array[] = []
  let orientation = 1
  let at = 2
  let scanned = false
  while (at + 1 < bytes.length) {
    if (bytes[at] !== 0xff) return null
    const marker = bytes[at + 1]
    if (marker === 0xff) { at += 1; continue }
    if (marker === 0xd9) { rest.push(bytes.subarray(at, at + 2)); break }
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8)) { rest.push(bytes.subarray(at, at + 2)); at += 2; continue }
    if (at + 4 > bytes.length) return null
    const length = view.getUint16(at + 2)
    const end = at + 2 + length
    if (length < 2 || end > bytes.length) return null
    const segment = bytes.subarray(at, end)
    at = end
    if (marker === 0xe1 && ascii(segment, 4, 6) === EXIF_HEADER) orientation = orientationOf(segment.subarray(10))
    // Of the application segments only JFIF, the colour profile and Adobe's colour transform are needed to draw the picture.
    const described = marker === 0xfe || (marker > 0xe0 && marker <= 0xef && marker !== 0xee
      && !(marker === 0xe2 && ascii(segment, 4, 12) === 'ICC_PROFILE\0'))
    if (!described) rest.push(segment)
    if (marker !== 0xda) continue
    scanned = true
    // The compressed picture: up to the next marker that is not part of it. A file cut short keeps what it has.
    const from = at
    while (at + 1 < bytes.length && !(bytes[at] === 0xff && bytes[at + 1] !== 0x00 && bytes[at + 1] !== 0xff && !(bytes[at + 1] >= 0xd0 && bytes[at + 1] <= 0xd7))) at += 1
    if (at + 1 >= bytes.length) at = bytes.length
    rest.push(bytes.subarray(from, at))
  }
  if (!scanned) return null
  if (orientation !== 1) {
    const tiff = orientationOnly(orientation)
    head.push(new Uint8Array([0xff, 0xe1, 0x00, 2 + EXIF_HEADER.length + tiff.length]), Uint8Array.from(EXIF_HEADER, (c) => c.charCodeAt(0)), tiff)
  }
  // JFIF, where there is one, stays first.
  if (rest[0]?.[1] === 0xe0) head.unshift(rest.shift()!)
  return join([bytes.subarray(0, 2), ...head, ...rest])
}

const CRC = Array.from({ length: 256 }, (_, n) => {
  let c = n
  for (let bit = 0; bit < 8; bit++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
  return c >>> 0
})
const crc32 = (bytes: Uint8Array) => (bytes.reduce((c, byte) => CRC[(c ^ byte) & 0xff] ^ (c >>> 8), 0xffffffff) ^ 0xffffffff) >>> 0

function pngChunk(type: string, data: Uint8Array): Uint8Array {
  const chunk = new Uint8Array(12 + data.length)
  const view = new DataView(chunk.buffer)
  view.setUint32(0, data.length)
  chunk.set(Uint8Array.from(type, (c) => c.charCodeAt(0)), 4)
  chunk.set(data, 8)
  view.setUint32(8 + data.length, crc32(chunk.subarray(4, 8 + data.length)))
  return chunk
}

const PNG_DESCRIPTIONS = new Set(['eXIf', 'tEXt', 'zTXt', 'iTXt', 'tIME'])

function png(bytes: Uint8Array): Uint8Array<ArrayBuffer> | null {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const parts: Uint8Array[] = [bytes.subarray(0, 8)]
  let orientation = 1
  let ended = false
  for (let at = 8; at + 12 <= bytes.length && !ended;) {
    const end = at + 12 + view.getUint32(at)
    if (end > bytes.length) return null
    const type = ascii(bytes, at + 4, 4)
    if (type === 'eXIf') orientation = orientationOf(bytes.subarray(at + 8, end - 4))
    if (!PNG_DESCRIPTIONS.has(type)) parts.push(bytes.subarray(at, end))
    ended = type === 'IEND'
    at = end
  }
  if (!ended) return null
  // After the header, before the picture.
  if (orientation !== 1) parts.splice(2, 0, pngChunk('eXIf', orientationOnly(orientation)))
  return join(parts)
}

function webpChunk(type: string, data: Uint8Array): Uint8Array {
  const chunk = new Uint8Array(8 + data.length + (data.length & 1))
  chunk.set(Uint8Array.from(type, (c) => c.charCodeAt(0)), 0)
  new DataView(chunk.buffer).setUint32(4, data.length, true)
  chunk.set(data, 8)
  return chunk
}

function webp(bytes: Uint8Array): Uint8Array<ArrayBuffer> | null {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const size = 8 + view.getUint32(4, true)
  if (size > bytes.length) return null
  const parts: Uint8Array[] = []
  let orientation = 1
  let extended: Uint8Array | null = null
  for (let at = 12; at + 8 <= size;) {
    const length = view.getUint32(at + 4, true)
    if (at + 8 + length > size) return null
    const type = ascii(bytes, at, 4)
    const end = Math.min(size, at + 8 + length + (length & 1))
    if (type === 'EXIF') {
      const data = bytes.subarray(at + 8, at + 8 + length)
      orientation = orientationOf(ascii(data, 0, 6) === EXIF_HEADER ? data.subarray(6) : data)
    } else if (type !== 'XMP ') {
      const chunk = type === 'VP8X' ? (extended = bytes.slice(at, end)) : bytes.subarray(at, end)
      parts.push(chunk)
    }
    at = end
  }
  if (!parts.length) return null
  if (extended) {
    extended[8] &= ~0x0c // neither EXIF nor XMP any more
    if (orientation !== 1) { extended[8] |= 0x08; parts.push(webpChunk('EXIF', orientationOnly(orientation))) }
  }
  const header = new Uint8Array(bytes.subarray(0, 12))
  new DataView(header.buffer).setUint32(4, 4 + parts.reduce((sum, part) => sum + part.length, 0), true)
  return join([header, ...parts])
}

/**
 * The same picture without what describes it, or null when the file cannot be read to the end of its parts (it is then not stored).
 * `type` is the declared type, already checked against the leading bytes.
 */
export function withoutCameraData(bytes: Uint8Array, type: string): Uint8Array<ArrayBuffer> | null {
  if (type === 'image/png') return png(bytes)
  if (type === 'image/webp') return webp(bytes)
  return jpeg(bytes)
}
