// MAINT-17: a deliberately small, bounded ZIP reader for import packages, and a store-only writer for the example
// package. Runs in the browser and in Node (tests), with no dependency: the central directory is read first, every
// declared size, name and ratio is checked against IMPORT_LIMITS before any byte is inflated, and inflation stops as
// soon as an entry produces more than it declared. Unsupported on purpose: ZIP64, encryption, multi-disk archives,
// compression other than store and deflate, symbolic links.
import { IMPORT_LIMITS, MANIFEST_FILENAME, POSTER_FOLDER } from '@/lib/show-import/contract'
import { KIT_FILES } from '@/lib/show-import/instructions'

export class PackageError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'PackageError'
  }
}

export interface ZipEntry {
  /** The name as stored, after removing one common top-level folder. */
  path: string
  method: 0 | 8
  compressedSize: number
  size: number
  crc32: number
  localHeaderOffset: number
}

export interface ZipDirectory {
  manifest: ZipEntry
  posters: ZipEntry[]
  /** System files (macOS resource forks, Finder and Explorer metadata) that were skipped, never extracted. */
  ignored: string[]
}

const IGNORED = /(^|\/)(__MACOSX\/.*|\.DS_Store|Thumbs\.db|desktop\.ini)$/i
const POSTER_FILE = new RegExp(`^${POSTER_FOLDER}/[^/]+\\.(?:jpe?g|png|webp)$`, 'i')

const u16 = (view: DataView, at: number) => view.getUint16(at, true)
const u32 = (view: DataView, at: number) => view.getUint32(at, true)

let crcTable: Uint32Array | null = null
export function crc32(bytes: Uint8Array): number {
  if (!crcTable) {
    crcTable = new Uint32Array(256)
    for (let n = 0; n < 256; n++) {
      let c = n
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
      crcTable[n] = c >>> 0
    }
  }
  let crc = 0xffffffff
  for (let i = 0; i < bytes.length; i++) crc = crcTable[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8)
  return (crc ^ 0xffffffff) >>> 0
}

/** A name is safe when it is relative, uses forward slashes, and has no empty, `.` or `..` segment or control character. */
function checkName(name: string): string | null {
  if (!name) return 'An archive entry has no name.'
  if (name.length > 255) return `An archive name is too long: ${name.slice(0, 60)}…`
  if (name.includes('\\')) return `Archive names must use forward slashes: ${name}`
  if (/[\u0000-\u001f\u007f]/.test(name)) return 'An archive name contains control characters.'
  if (name.startsWith('/') || /^[A-Za-z]:/.test(name)) return `Absolute paths are not allowed: ${name}`
  const segments = name.replace(/\/$/, '').split('/')
  if (segments.some((segment) => segment === '' || segment === '.' || segment === '..')) return `Unsafe path in the archive: ${name}`
  return null
}

/**
 * Reads and checks the central directory. Throws PackageError with an actionable message for anything outside the
 * contract: corruption, unsupported features, unsafe or duplicate names, unexpected files, or a limit exceeded.
 */
export function readZipDirectory(bytes: Uint8Array): ZipDirectory {
  if (bytes.length > IMPORT_LIMITS.packageBytes) throw new PackageError('The package is larger than 60 MB.')
  if (bytes.length < 22) throw new PackageError('The file is not a ZIP archive.')
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)

  // End of central directory: the last 22 bytes, before an optional comment of up to 65,535 bytes.
  let eocd = -1
  for (let at = bytes.length - 22; at >= Math.max(0, bytes.length - 22 - 0xffff); at--) {
    if (u32(view, at) === 0x06054b50 && at + 22 + u16(view, at + 20) === bytes.length) { eocd = at; break }
  }
  if (eocd < 0) {
    throw new PackageError(u32(view, 0) === 0x04034b50 ? 'The ZIP archive is damaged (its directory is missing).' : 'The file is not a ZIP archive.')
  }
  const disk = u16(view, eocd + 4)
  const cdDisk = u16(view, eocd + 6)
  const count = u16(view, eocd + 10)
  const cdSize = u32(view, eocd + 12)
  const cdOffset = u32(view, eocd + 16)
  if (disk !== 0 || cdDisk !== 0 || count !== u16(view, eocd + 8)) throw new PackageError('Split or multi-part ZIP archives are not supported.')
  if (count === 0xffff || cdSize === 0xffffffff || cdOffset === 0xffffffff) throw new PackageError('ZIP64 archives are not supported. Keep the package under 60 MB.')
  if (count > IMPORT_LIMITS.archiveEntries) throw new PackageError(`The archive has ${count} entries; at most ${IMPORT_LIMITS.archiveEntries} are allowed.`)
  if (cdOffset + cdSize > eocd) throw new PackageError('The ZIP archive is damaged (its directory is out of bounds).')

  const decoder = new TextDecoder('utf-8', { fatal: true })
  const raw: ZipEntry[] = []
  const directories: string[] = []
  const ignored: string[] = []
  const seen = new Set<string>()
  let at = cdOffset
  for (let i = 0; i < count; i++) {
    if (at + 46 > cdOffset + cdSize || u32(view, at) !== 0x02014b50) throw new PackageError('The ZIP archive is damaged (a directory entry is unreadable).')
    const madeBy = u16(view, at + 4) >>> 8
    const flags = u16(view, at + 8)
    const method = u16(view, at + 10)
    const crc = u32(view, at + 16)
    const compressedSize = u32(view, at + 20)
    const size = u32(view, at + 24)
    const nameLength = u16(view, at + 28)
    const extraLength = u16(view, at + 30)
    const commentLength = u16(view, at + 32)
    const external = u32(view, at + 38)
    const localHeaderOffset = u32(view, at + 42)
    if (at + 46 + nameLength > cdOffset + cdSize) throw new PackageError('The ZIP archive is damaged (a name is out of bounds).')
    let name: string
    try {
      name = decoder.decode(bytes.subarray(at + 46, at + 46 + nameLength))
    } catch {
      throw new PackageError('An archive name is not valid UTF-8 text.')
    }
    at += 46 + nameLength + extraLength + commentLength

    const problem = checkName(name)
    if (problem) throw new PackageError(problem)
    const folded = name.toLowerCase()
    if (seen.has(folded)) throw new PackageError(`The archive contains "${name}" more than once (names differing only in letter case count as the same).`)
    seen.add(folded)
    if (IGNORED.test(name)) { ignored.push(name); continue }
    if (name.endsWith('/')) { directories.push(name); continue }
    if (flags & 0x1) throw new PackageError(`Encrypted archive entries are not supported: ${name}`)
    if (madeBy === 3 && ((external >>> 16) & 0o170000) === 0o120000) throw new PackageError(`Symbolic links are not allowed: ${name}`)
    if (method !== 0 && method !== 8) throw new PackageError(`Unsupported compression in ${name}. Create the ZIP with standard (deflate) compression.`)
    if (compressedSize === 0xffffffff || size === 0xffffffff || localHeaderOffset === 0xffffffff) throw new PackageError('ZIP64 archives are not supported.')
    if (method === 0 && compressedSize !== size) throw new PackageError(`The ZIP archive is damaged (${name} has inconsistent sizes).`)
    if (size > 0 && compressedSize === 0) throw new PackageError(`The ZIP archive is damaged (${name}).`)
    if (size >= 64 * 1024 && size / compressedSize > IMPORT_LIMITS.compressionRatio) {
      throw new PackageError(`${name} is compressed suspiciously well (more than ${IMPORT_LIMITS.compressionRatio}:1) and was not opened.`)
    }
    if (localHeaderOffset + 30 + compressedSize > cdOffset) throw new PackageError(`The ZIP archive is damaged (${name} is out of bounds).`)
    raw.push({ path: name, method: method as 0 | 8, compressedSize, size, crc32: crc, localHeaderOffset })
  }

  // A package zipped as a folder ("my-import/shows.json") is read as if the folder were the root.
  const names = [...raw.map((entry) => entry.path), ...directories]
  const top = names[0]?.split('/')[0]
  const wrapped = !raw.some((entry) => entry.path === MANIFEST_FILENAME) && top && names.every((n) => n.startsWith(top + '/'))
    && raw.some((entry) => entry.path === `${top}/${MANIFEST_FILENAME}`)
  const entries = wrapped ? raw.map((entry) => ({ ...entry, path: entry.path.slice(top!.length + 1) })) : raw

  // The kit holds an example of a package in a folder; its own top level has the instructions and no manifest.
  const paths = raw.map((entry) => entry.path)
  if (paths.some((path) => path === KIT_FILES.prompt || path.endsWith(`/${KIT_FILES.prompt}`)) && !entries.some((entry) => entry.path === MANIFEST_FILENAME)) {
    throw new PackageError('This is the preparation kit, not a package. Give it to your AI assistant with your sources, and import the ZIP it returns.')
  }

  let manifest: ZipEntry | undefined
  const posters: ZipEntry[] = []
  let total = 0
  for (const entry of entries) {
    total += entry.size
    if (entry.path === MANIFEST_FILENAME) {
      if (entry.size > IMPORT_LIMITS.manifestBytes) throw new PackageError('shows.json is larger than 1 MB.')
      manifest = entry
    } else if (POSTER_FILE.test(entry.path)) {
      if (entry.size > IMPORT_LIMITS.posterBytes) throw new PackageError(`${entry.path} is larger than 15 MB.`)
      posters.push(entry)
    } else if (/\.(zip|7z|rar|gz|tgz|tar|bz2|xz)$/i.test(entry.path)) {
      throw new PackageError(`Archives inside the package are not allowed: ${entry.path}`)
    } else if (/^[^/]+\.json$/i.test(entry.path)) {
      throw new PackageError(`Name the manifest ${MANIFEST_FILENAME}; found ${entry.path}.`)
    } else {
      throw new PackageError(`Unexpected file in the package: ${entry.path}. Only ${MANIFEST_FILENAME} and JPEG, PNG or WebP images in ${POSTER_FOLDER}/ are allowed.`)
    }
  }
  if (!manifest) throw new PackageError(`The archive has no ${MANIFEST_FILENAME} at its top level.`)
  if (posters.length > IMPORT_LIMITS.posterFiles) throw new PackageError(`The package has ${posters.length} posters; at most ${IMPORT_LIMITS.posterFiles} are allowed.`)
  if (total > IMPORT_LIMITS.extractedBytes) throw new PackageError('The package expands to more than 200 MB.')
  return { manifest, posters, ignored }
}

/** Extracts one entry, enforcing its declared size while inflating and checking its CRC-32. */
export async function extractEntry(bytes: Uint8Array, entry: ZipEntry): Promise<Uint8Array> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const at = entry.localHeaderOffset
  if (at + 30 > bytes.length || u32(view, at) !== 0x04034b50) throw new PackageError(`The ZIP archive is damaged (${entry.path}).`)
  const start = at + 30 + u16(view, at + 26) + u16(view, at + 28)
  const end = start + entry.compressedSize
  if (end > bytes.length) throw new PackageError(`The ZIP archive is damaged (${entry.path} is truncated).`)
  const data = bytes.subarray(start, end)

  let output: Uint8Array
  if (entry.method === 0) {
    output = data.slice()
  } else {
    output = new Uint8Array(entry.size)
    let written = 0
    const stream = new Blob([data as BlobPart]).stream().pipeThrough(new DecompressionStream('deflate-raw'))
    const reader = stream.getReader()
    try {
      for (;;) {
        const { done, value } = await reader.read()
        if (done) break
        if (written + value.length > entry.size) throw new PackageError(`${entry.path} expands beyond its declared size and was rejected.`)
        output.set(value, written)
        written += value.length
      }
    } catch (error) {
      await reader.cancel().catch(() => {})
      if (error instanceof PackageError) throw error
      throw new PackageError(`The ZIP archive is damaged (${entry.path} could not be decompressed).`)
    }
    if (written !== entry.size) throw new PackageError(`The ZIP archive is damaged (${entry.path} is shorter than declared).`)
  }
  if (crc32(output) !== entry.crc32) throw new PackageError(`The ZIP archive is damaged (${entry.path} failed its checksum).`)
  return output
}

/** A store-only (uncompressed) ZIP: used for the downloadable example package. */
export function createStoredZip(files: ReadonlyArray<{ path: string; bytes: Uint8Array }>): Uint8Array {
  const encoder = new TextEncoder()
  const locals: Uint8Array[] = []
  const centrals: Uint8Array[] = []
  let offset = 0
  for (const file of files) {
    const name = encoder.encode(file.path)
    const crc = crc32(file.bytes)
    const local = new Uint8Array(30 + name.length)
    const lv = new DataView(local.buffer)
    lv.setUint32(0, 0x04034b50, true); lv.setUint16(4, 20, true); lv.setUint16(6, 0x0800, true)
    lv.setUint32(14, crc, true); lv.setUint32(18, file.bytes.length, true); lv.setUint32(22, file.bytes.length, true)
    lv.setUint16(26, name.length, true); local.set(name, 30)
    const central = new Uint8Array(46 + name.length)
    const cv = new DataView(central.buffer)
    cv.setUint32(0, 0x02014b50, true); cv.setUint16(4, 20, true); cv.setUint16(6, 20, true); cv.setUint16(8, 0x0800, true)
    cv.setUint32(16, crc, true); cv.setUint32(20, file.bytes.length, true); cv.setUint32(24, file.bytes.length, true)
    cv.setUint16(28, name.length, true); cv.setUint32(42, offset, true); central.set(name, 46)
    locals.push(local, file.bytes)
    centrals.push(central)
    offset += local.length + file.bytes.length
  }
  const cdSize = centrals.reduce((sum, c) => sum + c.length, 0)
  const end = new Uint8Array(22)
  const ev = new DataView(end.buffer)
  ev.setUint32(0, 0x06054b50, true); ev.setUint16(8, files.length, true); ev.setUint16(10, files.length, true)
  ev.setUint32(12, cdSize, true); ev.setUint32(16, offset, true)
  const out = new Uint8Array(offset + cdSize + 22)
  let at = 0
  for (const part of [...locals, ...centrals, end]) { out.set(part, at); at += part.length }
  return out
}
