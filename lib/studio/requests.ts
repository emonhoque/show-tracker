import type { Picture } from '@/lib/journal/draw/canvas'
import { searchArtists } from './artists'
import { StudioError, type KeptStub, type StudioApi, type StudioProblem } from './client'

// Studio's routes as the browser uses them. What the server refuses is a StudioError with its code.

const TIMEOUT_MS = 30_000
/** A browser sends no more than this for a page that is being closed. */
const KEEPALIVE_BYTES = 60_000
const REFUSALS = new Set<string>(['off', 'not_found', 'invalid', 'revision', 'not_attended', 'exists', 'full'] satisfies StudioProblem[])

async function ask<T>(path: string, init: RequestInit = {}): Promise<T> {
  let response: Response
  try { response = await fetch(`/api/studio${path}`, { cache: 'no-store', ...init, signal: AbortSignal.timeout(TIMEOUT_MS) }) } catch { throw new StudioError('offline') }
  const body = await response.json().catch(() => null) as Record<string, unknown> | null
  if (response.ok && body) return body as T
  const code = body?.code
  if (response.status === 401 || code === 'other_member') throw new StudioError('signed_out')
  // Without a connection the service worker answers in the server's place.
  if (response.status === 503 && body?.offline === true) throw new StudioError('offline')
  if (typeof code === 'string' && REFUSALS.has(code)) throw new StudioError(code as StudioProblem, { revision: typeof body?.revision === 'number' ? body.revision : undefined, lastSave: typeof body?.lastSave === 'string' ? body.lastSave : undefined })
  throw new StudioError(body?.demo === true ? 'demo' : 'failed')
}
const send = <T>(method: string, path: string, content: unknown): Promise<T> => {
  const body = JSON.stringify(content)
  return ask(path, { method, headers: { 'Content-Type': 'application/json' }, body, keepalive: new Blob([body]).size < KEEPALIVE_BYTES })
}

/** `member` goes with every save: a tab from before somebody else signed in cannot save into their Studio. */
export const serverStudio = (member: string): StudioApi => ({
  studio: () => ask(''),
  keep: (request) => send('POST', '', { member, ...request }),
  remove: async (id, revision) => { await send('DELETE', `/${id}`, { revision }) },
  artists: searchArtists,
})
export const stubOfShow = async (showId: string) => (await ask<{ stub: KeptStub | null }>(`/shows/${showId}`)).stub

const posters = new Map<string, Promise<Picture | null>>()
/** The poster of a show for a stub that is printed with it, through the application's own address so that the stub can be saved as an image. Null where it cannot be had. */
export function posterOf(url: string): Promise<Picture | null> {
  const here = posters.get(url)
  if (here) return here
  const picture = new Image()
  picture.src = url.startsWith('data:') ? url : `/api/image-proxy?url=${encodeURIComponent(url)}`
  const read = picture.decode().then(() => picture, () => { posters.delete(url); return null })
  posters.set(url, read)
  return read
}
