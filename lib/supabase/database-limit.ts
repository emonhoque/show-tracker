/**
 * The time limit of a database request. The database itself cuts a member's statement at 8 seconds, so an answer that takes
 * this long is not coming: the connection is lost or the service is stuck.
 */
export const DATABASE_LIMIT_MS = 30_000

/**
 * `fetch` for the two server clients. Only database requests (`/rest/v1/`) are limited: stopping the renewal of a session
 * halfway could sign a member out. What was stopped reads as a failed request, so a caller answers "could not", never "not
 * signed in". A stopped write may have been saved all the same, so nothing may repeat it by itself.
 */
export const limitedFetch: typeof fetch = async (input, init) => {
  const address = new URL(typeof input === 'string' || input instanceof URL ? input : input.url)
  if (!address.pathname.startsWith('/rest/v1/')) return fetch(input, init)
  const limit = AbortSignal.timeout(DATABASE_LIMIT_MS)
  try {
    return await fetch(input, { ...init, signal: init?.signal ? AbortSignal.any([init.signal, limit]) : limit })
  } catch (error) {
    if (!limit.aborted) throw error
    console.error(`Database request stopped after ${DATABASE_LIMIT_MS / 1000} seconds`)
    // The client library repeats a read that failed, a TimeoutError too, up to three times. It never repeats an aborted request.
    throw new DOMException('The database did not answer in time', 'AbortError')
  }
}
