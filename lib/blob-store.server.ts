import 'server-only'
import { describeBlobProblem, isTrustedBlobHost, resolveBlobWriteTarget } from '@/lib/blob-store'

/** Refusal to write to Blob. The message names the problem, never a value. */
export class BlobTargetError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'BlobTargetError'
  }
}

/**
 * The only way to obtain a Blob write token. Throws unless the configured token
 * belongs to the trusted store, so every stored URL passes the read allow-list.
 */
export function getBlobWriteTarget(): { token: string; storeId: string; host: string } {
  const token = process.env.BLOB_READ_WRITE_TOKEN
  const target = resolveBlobWriteTarget(token)
  if (!target.ok) throw new BlobTargetError(describeBlobProblem(target.problem))
  return { token: token as string, storeId: target.storeId, host: target.host }
}

/** The longest a page waits for the file store, all attempts of its client together. An upload is at most 4,000,000 bytes. */
export const STORE_LIMIT_MS = 30_000

/**
 * One request to the file store, given up after the limit. The store's client repeats a request that fails, ten times with
 * growing pauses, and takes an ordinary timeout for such a failure; only an AbortError ends it. A stopped upload may still
 * have been stored: nothing refers to it, and Bulk Import finds its own by name when it tries again.
 */
export async function withinStoreLimit<T>(request: (abortSignal: AbortSignal) => Promise<T>, limitMs = STORE_LIMIT_MS): Promise<T> {
  const controller = new AbortController()
  let timer: ReturnType<typeof setTimeout> | undefined
  const limit = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      const reason = new DOMException('The file store did not answer in time.', 'AbortError')
      controller.abort(reason)
      reject(reason)
    }, limitMs)
  })
  try {
    return await Promise.race([request(controller.signal), limit])
  } finally {
    clearTimeout(timer)
  }
}

/** True only for an https URL inside the trusted store. */
export function isManagedBlobUrl(value: string | null | undefined): value is string {
  const url = value ? URL.parse(value) : null
  return Boolean(url) && url!.protocol === 'https:' && isTrustedBlobHost(url!.hostname)
}

/** True when the upload landed in the store the guard approved. */
export function uploadLandedInTarget(uploadedUrl: string, host: string): boolean {
  return URL.parse(uploadedUrl)?.host === host
}
