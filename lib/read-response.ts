/**
 * Reads an API response in one place. A successful response gives its JSON body (`null` when the body is empty or not
 * JSON); a failed one throws an `Error` carrying the `error` message the route sent, or `fallback` when it sent none.
 */
export async function readResponse<T = unknown>(response: Response, fallback: string): Promise<T> {
  const data = await response.json().catch(() => null)
  if (!response.ok) throw new Error(typeof data?.error === 'string' && data.error ? data.error : fallback)
  return data as T
}
