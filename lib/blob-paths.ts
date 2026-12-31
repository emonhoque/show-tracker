// Pathnames for NEW poster and merchandise uploads (Bundle 7B, WP-B). Pure and client-safe: it never touches Blob.
//
//   posters/YYYY/MM/<unique-filename>      merch/YYYY/MM/<unique-filename>
//
// YYYY/MM is the UPLOAD time, in UTC, read on the server when the file is stored: never the show date, a purchase date,
// a member-chosen date or file metadata. The filename keeps the earlier scheme (<epoch ms>-<random>.<ext>), so names stay
// unique and an old flat name (posters/<epoch>-<random>.<ext>) and a new nested one can never collide.
//
// Legacy flat objects stay valid and untouched. Bulk Import names (`posters/import-<operation>-<hash>.<ext>`) are a
// separate, database-pinned convention and are deliberately NOT produced here.

export type UploadKind = 'poster' | 'merch'

export const UPLOAD_PREFIX: Record<UploadKind, string> = { poster: 'posters', merch: 'merch' }

/** `YYYY/MM` for the instant, in UTC (month is 01 to 12). */
export function uploadMonthSegment(at: Date): string {
  return `${String(at.getUTCFullYear()).padStart(4, '0')}/${String(at.getUTCMonth() + 1).padStart(2, '0')}`
}

/** The pathname for a new upload. `random` is injectable for tests. */
export function newUploadPath(
  kind: UploadKind,
  extension: string,
  at: Date = new Date(),
  random: () => number = Math.random,
): string {
  return `${UPLOAD_PREFIX[kind]}/${uploadMonthSegment(at)}/${at.getTime()}-${random().toString(36).substring(2)}.${extension}`
}

/**
 * The pathname for an upload whose request can come more than once: `unique` (lowercase hex) is made from the request itself, so the same
 * request has the same name whenever it arrives in that month. The number in front is the start of the month instead of the moment.
 */
export function repeatedUploadPath(kind: UploadKind, extension: string, unique: string, at: Date = new Date()): string {
  return `${UPLOAD_PREFIX[kind]}/${uploadMonthSegment(at)}/${Date.UTC(at.getUTCFullYear(), at.getUTCMonth())}-${unique}.${extension}`
}

const KINDS = Object.keys(UPLOAD_PREFIX) as UploadKind[]

/**
 * Recognises a poster or merchandise object pathname written by the upload routes, in either layout.
 * `layout` is 'nested' (`posters/2026/12/…`) or 'legacy' (flat `posters/<epoch>-<random>.<ext>`). Anything else
 * (avatars, `posters/import-…`, other folders, extra path parts) is null.
 */
export function parseUploadPath(pathname: string): { kind: UploadKind; layout: 'nested' | 'legacy' } | null {
  const path = pathname.replace(/^\//, '')
  for (const kind of KINDS) {
    const prefix = UPLOAD_PREFIX[kind]
    if (new RegExp(`^${prefix}/\\d{4}/(?:0[1-9]|1[0-2])/\\d+-[a-z0-9]+\\.(?:jpg|png|webp)$`).test(path)) return { kind, layout: 'nested' }
    if (new RegExp(`^${prefix}/\\d+-[a-z0-9]+\\.(?:jpg|png|webp)$`).test(path)) return { kind, layout: 'legacy' }
  }
  return null
}
