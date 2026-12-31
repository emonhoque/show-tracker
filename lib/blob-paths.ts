// Pathnames for NEW uploads (Bundle 7B, WP-B; a folder per kind of picture, DR-557). Pure and client-safe: it never touches Blob.
//
//   <folder of the kind>/YYYY/MM/<number>-<unique>.<ext>
//
// The table below is the only place that names a folder. The browser names a kind, never a path, and the server takes no other (uploadKind).
// YYYY/MM is the UPLOAD time, in UTC, read on the server when the file is stored: never the show date, a purchase date,
// a member-chosen date or file metadata. Every stored picture is public for whoever has its address, so no part of it says who
// uploaded a picture, whose it is or what it is called. private.unused_pictures knows merchandise by this form of the name.
//
// Pictures stored before stay where they are and stay valid: the flat names (posters/<epoch>-<random>.<ext>), and pictures of artists,
// venues, groups and festivals under posters/. Two conventions are deliberately NOT produced here: Bulk Import names
// (`posters/import-<operation>-<hash>.<ext>`), which the database pins, and profile pictures (`avatars/…`, lib/profile-photo.server.ts).

/** What a picture is of, and its folder. `group` is a group's own artwork, `festival` the logo and banner of Festival Mode. */
export const UPLOAD_PREFIX = {
  poster: 'posters', artist: 'artists', venue: 'venues', group: 'groups', festival: 'festivals', merch: 'merch',
} as const

export type UploadKind = keyof typeof UPLOAD_PREFIX

const KINDS = Object.keys(UPLOAD_PREFIX) as UploadKind[]

/** The kind a request names, or null for anything that is not exactly one of the table. */
export function uploadKind(value: unknown): UploadKind | null {
  return KINDS.find((kind) => kind === value) ?? null
}

/** `YYYY/MM` for the instant, in UTC (month is 01 to 12). */
export function uploadMonthSegment(at: Date): string {
  return `${String(at.getUTCFullYear()).padStart(4, '0')}/${String(at.getUTCMonth() + 1).padStart(2, '0')}`
}

const uploadPath = (kind: UploadKind, at: Date, number: number, unique: string, extension: string) =>
  `${UPLOAD_PREFIX[kind]}/${uploadMonthSegment(at)}/${number}-${unique}.${extension}`

/** 160 random bits in lowercase hex: a public address that nobody can guess. */
const randomName = () => Array.from(crypto.getRandomValues(new Uint8Array(20)), (byte) => byte.toString(16).padStart(2, '0')).join('')

/** The pathname for a new upload. `random` is injectable for tests. */
export function newUploadPath(kind: UploadKind, extension: string, at: Date = new Date(), random: () => string = randomName): string {
  return uploadPath(kind, at, at.getTime(), random(), extension)
}

/**
 * The pathname for an upload whose request can come more than once: `unique` (lowercase hex) is made from the request itself, so the same
 * request has the same name whenever it arrives in that month. The number in front is the start of the month instead of the moment.
 */
export function repeatedUploadPath(kind: UploadKind, extension: string, unique: string, at: Date = new Date()): string {
  return uploadPath(kind, at, Date.UTC(at.getUTCFullYear(), at.getUTCMonth()), unique, extension)
}

/** The kinds that were uploaded before there were folders by month. */
const FLAT: readonly UploadKind[] = ['poster', 'merch']

/**
 * Recognises an object pathname written by the upload routes, in either layout.
 * `layout` is 'nested' (`artists/2026/12/…`) or 'legacy' (flat `posters/<epoch>-<random>.<ext>`). Anything else
 * (avatars, `posters/import-…`, other folders, extra path parts) is null.
 */
export function parseUploadPath(pathname: string): { kind: UploadKind; layout: 'nested' | 'legacy' } | null {
  const path = pathname.replace(/^\//, '')
  for (const kind of KINDS) {
    const prefix = UPLOAD_PREFIX[kind]
    if (new RegExp(`^${prefix}/\\d{4}/(?:0[1-9]|1[0-2])/\\d+-[a-z0-9]+\\.(?:jpg|png|webp)$`).test(path)) return { kind, layout: 'nested' }
    if (FLAT.includes(kind) && new RegExp(`^${prefix}/\\d+-[a-z0-9]+\\.(?:jpg|png|webp)$`).test(path)) return { kind, layout: 'legacy' }
  }
  return null
}
