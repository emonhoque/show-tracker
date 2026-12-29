import { StudioError } from './client'
import type { Found } from './festival'

// The artist search of the festival editor, on the route that members already use to add a show (/api/artists/search). Looking adds nobody to Show Tracker.

const TIMEOUT_MS = 12_000
const MOST = 8
const text = (value: unknown) => (typeof value === 'string' && value.trim() ? value : undefined)

/** The answer of the route as artists for a bill. Those Show Tracker knows come first, under the name they have there. */
export function foundIn(body: unknown): Found[] {
  const list = (body as { artists?: unknown } | null)?.artists
  if (!Array.isArray(list)) return []
  const found = list.flatMap((one: { id?: unknown; name?: unknown; show_tracker?: { id?: unknown; artist_name?: unknown } | null } | null): Found[] => {
    const artist = text(one?.show_tracker?.id), spotify = text(one?.id), name = text(one?.show_tracker?.artist_name) ?? text(one?.name)
    return name ? [{ name, ...(artist && { artist }), ...(spotify && { spotify }) }] : []
  })
  return [...found.filter(({ artist }) => artist), ...found.filter(({ artist }) => !artist)]
}

export async function searchArtists(query: string, signal: AbortSignal): Promise<Found[]> {
  let response: Response
  try {
    response = await fetch(`/api/artists/search?${new URLSearchParams({ q: query, limit: String(MOST) })}`, { cache: 'no-store', signal: AbortSignal.any([signal, AbortSignal.timeout(TIMEOUT_MS)]) })
  } catch { throw new StudioError('offline') }
  const body = await response.json().catch(() => null) as { offline?: boolean } | null
  if (response.ok) return foundIn(body)
  // Without a connection the service worker answers in the server's place.
  throw new StudioError(response.status === 401 ? 'signed_out' : response.status === 503 && body?.offline === true ? 'offline' : 'failed')
}
