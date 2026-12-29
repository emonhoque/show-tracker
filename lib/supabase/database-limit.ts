/**
 * The time limit of a database request. The database itself cuts a member's statement at 8 seconds, so an answer that takes
 * this long is not coming: the connection is lost or the service is stuck.
 */
export const DATABASE_LIMIT_MS = 30_000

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

/**
 * `fetch` for the two server clients. Only database requests (`/rest/v1/`) are limited: stopping the renewal of a session
 * halfway could sign a member out. What was stopped reads as a failed request, so a caller answers "could not", never "not
 * signed in". A stopped write may have been saved all the same, so nothing may repeat it by itself.
 */
export const limitedFetch: typeof fetch = async (input, init) => {
  const address = new URL(typeof input === 'string' || input instanceof URL ? input : input.url)
  if (!address.pathname.startsWith('/rest/v1/')) return fetch(input, init)
  const limit = AbortSignal.timeout(DATABASE_LIMIT_MS)
  const method = (init?.method ?? (input instanceof Request ? input.method : 'GET')).toUpperCase()
  try {
    if (!init?.signal && (method === 'GET' || method === 'HEAD')) return await limitedRead(input, init, limit)
    return await fetch(input, { ...init, signal: init?.signal ? AbortSignal.any([init.signal, limit]) : limit })
  } catch (error) {
    if (!limit.aborted) throw error
    console.error(`Database request stopped after ${DATABASE_LIMIT_MS / 1000} seconds`)
    // The client library repeats a read that failed, a TimeoutError too, up to three times. It never repeats an aborted request.
    throw new DOMException('The database did not answer in time', 'AbortError')
  }
}
