/**
 * The time limit of a database request. The database itself cuts a member's statement at 8 seconds, so an answer that takes
 * this long is not coming: the connection is lost or the service is stuck.
 */
export const DATABASE_LIMIT_MS = 30_000

/**
 * The time limit of asking Supabase Auth whose session a request carries. Every page and every request waits for this answer. One that
 * does not come reads as "could not be checked" (lib/supabase/unchecked.ts), which never signs anybody out.
 */
export const SESSION_CHECK_LIMIT_MS = 10_000

/**
 * The time limit of a request to the Journal's photo store: a photo of at most 1 MB, up to a hundred addresses, or a hundred files to delete.
 * It ends well before the page gives up on the server, so the member is told. A photo whose sending was stopped may still arrive. That is safe:
 * its number and its file name were given out before (`sendPhoto`), so sending it again finds that same file and never makes a second one.
 */
export const PHOTO_STORE_LIMIT_MS = 20_000
const SESSION_CHECK = /^\/auth\/v1\/(user|\.well-known\/jwks\.json)$/

/**
 * Ends with the signal, whatever becomes of the answer. An answer that came stops listening: a listener keeps its answer, and everything read
 * with it, in the server's memory until the limit is over.
 */
function until<T>(limit: AbortSignal, answer: Promise<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    const stop = () => reject(limit.reason)
    limit.addEventListener('abort', stop, { once: true })
    answer.then(resolve, reject).finally(() => limit.removeEventListener('abort', stop))
  })
}

/**
 * A read is asked for without a signal: with one, the rendering of a page no longer shares the answer between the places that
 * ask for the same thing, and every one of them would reach the database. The limit therefore stands around the read, its
 * body included; what comes later is dropped.
 */
async function limitedRead(input: RequestInfo | URL, init: RequestInit | undefined, limit: AbortSignal): Promise<Response> {
  const response = await until(limit, fetch(input, init))
  if (!response.body) return response
  return new Response(await until(limit, response.arrayBuffer()), { status: response.status, statusText: response.statusText, headers: response.headers })
}

/** Two changes that wait for each other (40P01): the database ends one of them, takes all of it back and lets the other go on. */
async function endedForAnother(response: Response): Promise<boolean> {
  if (response.status < 400) return false
  const answer = await response.clone().json().catch(() => null) as { code?: unknown } | null
  return answer?.code === '40P01'
}

/** A change, asked for once more when the database ended it for another one that is through by then. Nothing of it was saved, so nothing is doubled. */
async function change(input: RequestInfo | URL, init: RequestInit): Promise<Response> {
  const response = await fetch(input, init)
  const again = (typeof input === 'string' || input instanceof URL) && (init.body == null || typeof init.body === 'string')
  return again && await endedForAnother(response) ? fetch(input, init) : response
}

/**
 * `fetch` for the two server clients. Database requests (`/rest/v1/`), the photo store (`/storage/v1/`) and the check of a session are limited,
 * nothing else: stopping the renewal of a session halfway could sign a member out. What was stopped reads as a failed request, so a caller
 * answers "could not", never "not signed in". A stopped write may have been saved all the same, so nothing may repeat it by itself.
 * The one change that is repeated, once, is one that the database took back itself (`change`).
 */
export const limitedFetch: typeof fetch = async (input, init) => {
  const address = new URL(typeof input === 'string' || input instanceof URL ? input : input.url)
  const method = (init?.method ?? (input instanceof Request ? input.method : 'GET')).toUpperCase()
  const service = method === 'GET' && SESSION_CHECK.test(address.pathname) ? { log: 'Session check', name: 'The sign-in service', longest: SESSION_CHECK_LIMIT_MS }
    : address.pathname.startsWith('/rest/v1/') ? { log: 'Database request', name: 'The database', longest: DATABASE_LIMIT_MS }
    : address.pathname.startsWith('/storage/v1/') ? { log: 'Photo store request', name: 'The photo store', longest: PHOTO_STORE_LIMIT_MS } : null
  if (!service) return fetch(input, init)
  const { longest } = service
  const limit = AbortSignal.timeout(longest)
  try {
    if (!init?.signal && (method === 'GET' || method === 'HEAD')) return await limitedRead(input, init, limit)
    const limited = { ...init, signal: init?.signal ? AbortSignal.any([init.signal, limit]) : limit }
    return await (address.pathname.startsWith('/rest/v1/') ? change(input, limited) : fetch(input, limited))
  } catch (error) {
    if (!limit.aborted) throw error
    console.error(`${service.log} stopped after ${longest / 1000} seconds`)
    // The client library repeats a read that failed, a TimeoutError too, up to three times. It never repeats an aborted request.
    throw new DOMException(`${service.name} did not answer in time`, 'AbortError')
  }
}
