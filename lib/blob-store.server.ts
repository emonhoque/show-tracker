import 'server-only'
import { serviceAnswered, type ServiceAnswer } from '@/lib/admin-alerts/services.server'
import { blobSettings, describeBlobProblem, isTrustedBlobHost, resolveBlobWriteTarget } from '@/lib/blob-store'

/** Refusal to write to Blob. The message names the problem, never a value. */
export class BlobTargetError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'BlobTargetError'
  }
}

/**
 * The only way to reach the store for writing. `credentials` goes into every call of the store's client: the token, or only the store, and then
 * the client takes the short-lived credentials of this deployment by itself. Throws unless it is the trusted store, so every stored URL
 * passes the read allow-list.
 */
export function getBlobWriteTarget(): { credentials: { token: string } | { storeId: string }; storeId: string; host: string } {
  const settings = blobSettings(process.env)
  const target = resolveBlobWriteTarget(settings)
  if (!target.ok) throw new BlobTargetError(describeBlobProblem(target.problem))
  return { credentials: settings.token ? { token: settings.token } : { storeId: target.storeId }, storeId: target.storeId, host: target.host }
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
    const answer = await Promise.race([request(controller.signal), limit])
    serviceAnswered('picture_storage', 'works')
    return answer
  } catch (error) {
    serviceAnswered('picture_storage', storeProblem(error))
    throw error
  } finally {
    clearTimeout(timer)
  }
}

/** What a failure says about the store itself, by the sentences of its client (tests/infrastructure/file-store-limit.test.mjs compares them with the installed one). A file
 * that is not there, is there already or has the wrong form says nothing. */
const STORE_SAYS: [RegExp, ServiceAnswer][] = [
  [/access denied|store (?:does not exist|has been suspended)/i, 'credentials'], [/too many requests/i, 'rate_limited'], [/currently not available|unknown error/i, 'unavailable'],
]
export const storeProblem = (error: unknown): ServiceAnswer => (error instanceof DOMException && error.name === 'AbortError' ? 'timeout'
  : error instanceof Error ? STORE_SAYS.find(([said]) => said.test(error.message))?.[1] ?? null : null)

/** True only for an https URL inside the trusted store. */
export function isManagedBlobUrl(value: string | null | undefined): value is string {
  const url = value ? URL.parse(value) : null
  return Boolean(url) && url!.protocol === 'https:' && isTrustedBlobHost(url!.hostname)
}

/** True when the upload landed in the store the guard approved. */
export function uploadLandedInTarget(uploadedUrl: string, host: string): boolean {
  return URL.parse(uploadedUrl)?.host === host
}
