// Vercel Blob store trust (DEC-076, revising DEC-075).
//
// V1 and V2 deliberately share ONE Blob store and the existing BLOB_READ_WRITE_TOKEN
// (an owner-approved architectural decision, see docs/v2/SECURITY.md "Shared Blob
// store"). There is no V2 store and no separate directory structure. What this module
// does instead is keep the application from trusting or writing to ANY OTHER store:
//
//   * reads (avatar allow-list, image proxy, CSP, next/image): the trusted store's host
//     exactly, never `*.public.blob.vercel-storage.com`, because anyone can create a store;
//   * writes: the token's embedded store id (`vercel_blob_rw_<storeId>_<secret>`) must be
//     the trusted store, so every URL the application stores passes the read check.
//
// The store id is an identifier, not a credential: it is the first label of every public
// object URL and was already in tracked source. No imports, so Node, next.config.ts and
// the browser can all load it. It never reads the token itself.

export const BLOB_HOST_SUFFIX = '.public.blob.vercel-storage.com'

/** The one store this application reads from and writes to. */
export const TRUSTED_BLOB_STORE_IDS: readonly string[] = ['dorosdstv5ifoevu']

const TOKEN_PATTERN = /^vercel_blob_rw_([A-Za-z0-9]+)_[A-Za-z0-9]+$/

export type BlobTargetProblem = 'token-missing' | 'token-malformed' | 'token-store-untrusted'

export type BlobTarget =
  | { ok: true; storeId: string; host: string }
  | { ok: false; problem: BlobTargetProblem }

const PROBLEM_MESSAGES: Record<BlobTargetProblem, string> = {
  'token-missing': 'BLOB_READ_WRITE_TOKEN is not set.',
  'token-malformed': 'BLOB_READ_WRITE_TOKEN is not a Vercel Blob read/write token.',
  'token-store-untrusted': 'BLOB_READ_WRITE_TOKEN belongs to a store this application does not trust (lib/blob-store.ts).',
}

export function blobHostForStore(storeId: string): string {
  return storeId + BLOB_HOST_SUFFIX
}

export function storeIdFromToken(token: string | null | undefined): string | null {
  const match = token ? TOKEN_PATTERN.exec(token) : null
  return match ? match[1].toLowerCase() : null
}

/** Decides whether a write may go ahead. Fails closed. */
export function resolveBlobWriteTarget(token: string | null | undefined): BlobTarget {
  if (!token) return { ok: false, problem: 'token-missing' }
  const storeId = storeIdFromToken(token)
  if (!storeId) return { ok: false, problem: 'token-malformed' }
  if (!TRUSTED_BLOB_STORE_IDS.includes(storeId)) return { ok: false, problem: 'token-store-untrusted' }
  return { ok: true, storeId, host: blobHostForStore(storeId) }
}

export function describeBlobProblem(problem: BlobTargetProblem): string {
  return PROBLEM_MESSAGES[problem]
}

/**
 * Startup check (next.config.ts). Throws only for a token that is set but belongs to
 * another store (or is malformed). An unset token is not an error: uploads simply fail
 * closed, so local work without Blob continues.
 */
export function assertBlobConfigConsistent(token: string | null | undefined): void {
  if (!token) return
  const target = resolveBlobWriteTarget(token)
  if (!target.ok) throw new Error(PROBLEM_MESSAGES[target.problem])
}

/** Hosts the application may read images from. */
export function trustedBlobHosts(): string[] {
  return TRUSTED_BLOB_STORE_IDS.map(blobHostForStore)
}

export function isTrustedBlobHost(hostname: string): boolean {
  return trustedBlobHosts().includes(hostname.toLowerCase())
}

/**
 * An image URL in the trusted store, by exact host. Mirrors the database CHECK `show_series_artwork_trusted`
 * (MIG-028): https, at most 2048 characters, no whitespace. Keep the two identical.
 */
export function isTrustedBlobUrl(value: string | null | undefined): boolean {
  if (!value || value.length > 2048 || !value.startsWith('https://')) return false
  return trustedBlobHosts().some((host) => new RegExp(String.raw`^https://${host.replaceAll('.', String.raw`\.`)}/\S*$`, 'i').test(value))
}
