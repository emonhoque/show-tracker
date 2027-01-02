import 'server-only'
import { createHash } from 'node:crypto'
import sharp from 'sharp'
import { BlobNotFoundError, del, head, put } from '@vercel/blob'
import { getBlobWriteTarget, isManagedBlobUrl, uploadLandedInTarget, withinStoreLimit } from '@/lib/blob-store.server'
import { IMPORT_LIMITS } from '@/lib/show-import/contract'
import { matchesImageSignature } from '@/lib/image-file'
import { imageExtensionFor } from '@/lib/image-upload'

// MAINT-17 poster processing (DEC-282). The bytes the browser sends are untrusted: the declared type must match the
// leading bytes, sharp must decode the whole image within the pixel limits as one still frame of that type, and the
// stored file is a fresh encoding (orientation applied, metadata dropped, at most 4096 px on its longest side) at high
// quality. Objects are named after the operation and the SHA-256 of the uploaded bytes, so a retried upload of the
// same poster lands on the same name and never overwrites anything else.

export const IMPORT_POSTER_TYPES = ['image/jpeg', 'image/png', 'image/webp'] as const
export type ImportPosterType = (typeof IMPORT_POSTER_TYPES)[number]

const FORMATS = { 'image/jpeg': 'jpeg', 'image/png': 'png', 'image/webp': 'webp' } as const

export const importPosterPath = (operation: string, sha256: string, type: ImportPosterType, mixed = false) =>
  `posters/import-${operation}-${mixed ? sha256 : sha256.slice(0, 16)}.${imageExtensionFor(type)}`

export const sha256Of = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex')

export type ProcessedPoster = { ok: true; data: Buffer; type: ImportPosterType } | { ok: false; error: string }

export async function processImportPoster(bytes: Uint8Array, declared: string): Promise<ProcessedPoster> {
  if (!(IMPORT_POSTER_TYPES as readonly string[]).includes(declared)) return { ok: false, error: 'Posters must be JPEG, PNG or WebP images.' }
  const type = declared as ImportPosterType
  if (bytes.length === 0 || bytes.length > IMPORT_LIMITS.uploadBytes) return { ok: false, error: 'The poster is empty or too large.' }
  if (!matchesImageSignature(bytes.subarray(0, 16), type)) return { ok: false, error: 'The poster contents do not match its image type.' }
  try {
    const input = sharp(bytes, { limitInputPixels: IMPORT_LIMITS.imagePixels, failOn: 'warning' })
    const meta = await input.metadata()
    if (meta.format !== FORMATS[type] || (meta.pages ?? 1) > 1 || !meta.width || !meta.height
      || meta.width > IMPORT_LIMITS.imageSide || meta.height > IMPORT_LIMITS.imageSide) {
      return { ok: false, error: 'The poster must be a still JPEG, PNG or WebP image within 10,000 pixels on each side.' }
    }
    const edge = IMPORT_LIMITS.storedEdge
    const pipeline = input.autoOrient().resize(edge, edge, { fit: 'inside', withoutEnlargement: true })
    const data = await (type === 'image/jpeg' ? pipeline.jpeg({ quality: 90, mozjpeg: true })
      : type === 'image/png' ? pipeline.png({ compressionLevel: 9 })
      : pipeline.webp({ quality: 90 })).toBuffer()
    return { ok: true, data, type }
  } catch {
    return { ok: false, error: 'The poster could not be read as an image.' }
  }
}

// ---- Storage -------------------------------------------------------------------------------------------------------------

/** Stores one processed poster under its operation name, or returns the existing object of a retried upload. */
export async function storeImportPoster(path: string, data: Buffer, type: ImportPosterType): Promise<string> {
  const target = getBlobWriteTarget()
  const existing = await withinStoreLimit((abortSignal) => head(path, { ...target.credentials, abortSignal })).catch((error) => {
    if (error instanceof BlobNotFoundError) return null
    throw error
  })
  const url = existing ? existing.url
    : (await withinStoreLimit((abortSignal) => put(path, data, { access: 'public', contentType: type, allowOverwrite: false, ...target.credentials, abortSignal }))).url
  if (!uploadLandedInTarget(url, target.host) || URL.parse(url)?.pathname !== `/${path}`) throw new Error('Unexpected store location')
  return url
}

/** True only for an object this importer named for this operation: the trusted host and `posters/import-<operation>-…`. */
export function isOperationPosterUrl(url: string, operation: string): boolean {
  const parsed = URL.parse(url)
  return Boolean(parsed) && isManagedBlobUrl(url) && !parsed!.search && !parsed!.hash
    && new RegExp(`^/posters/import-${operation}-[0-9a-f]{16}\\.(?:jpg|png|webp)$`).test(parsed!.pathname)
}

/**
 * Deletes the operation's own posters that the database released (recorded on this operation and used by no show).
 * Anything else is never deleted. Returns how many could not be deleted (left as orphans, which BLOB-STORAGE.md accepts).
 */
export async function deleteReleasedPosters(urls: readonly string[], operation: string): Promise<number> {
  const own = urls.filter((url) => isOperationPosterUrl(url, operation))
  if (!own.length) return urls.length
  try {
    const { credentials } = getBlobWriteTarget()
    await withinStoreLimit((abortSignal) => del(own, { ...credentials, abortSignal }))
    return urls.length - own.length
  } catch {
    console.error('Could not clean up the posters of a failed show import')
    return urls.length
  }
}
