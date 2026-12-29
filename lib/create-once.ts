// A record that a form creates: its request carries a key of its own. If the answer is lost and the member tries again, the second request
// carries the same key, and the server answers with the record of the first one (lib/create-once.server.ts).

export const CREATE_KEY_HEADER = 'Idempotency-Key'

/** The requests of this page that have no answer yet, or an error, and the key each one carries. */
const open = new Map<string, string>()

/**
 * `fetch` for a request that creates one record. The same request keeps its key until it has succeeded, also from a form that was closed and
 * opened again. A changed request, or the same one after a success, is a new record.
 */
export async function fetchNew(url: string, init: RequestInit & { body?: string }): Promise<Response> {
  const request = `${url}\n${init.body ?? ''}`
  const key = open.get(request) ?? crypto.randomUUID?.()
  if (!key) return fetch(url, init) // a browser without randomUUID: as it was before
  open.set(request, key)
  const response = await fetch(url, { ...init, headers: { ...init.headers as Record<string, string>, [CREATE_KEY_HEADER]: key } })
  if (response.ok) {
    await response.clone().arrayBuffer() // an answer that breaks off is a lost one
    open.delete(request)
  }
  return response
}
