import type { CardFacts, CardLayout } from './document'

// The Journal's routes as the browser uses them. Everything that talks to the server goes through this one object, so a test or the UI Kit can
// put another in its place. What the server refuses is a JournalError with its code; the words for it are in problems.ts.

export type JournalView = 'wall' | 'crate'
export interface CardSummary { id: string; showId: string | null; revision: number; facts: CardFacts; previewUrl: string | null; updatedAt: string }
export interface CardShow { showId: string; facts: CardFacts; posterUrl: string | null }
export interface JournalStorage { usedBytes: number; limitBytes: number; photosAllowed: boolean; reason: 'member' | 'store' | null }
export interface Journal { view: JournalView | null; cards: CardSummary[]; shows: CardShow[]; storage: JournalStorage }
export interface JournalCard {
  id: string; showId: string | null; revision: number
  /** As saved with the card, and as the show is now: null when it is gone. */
  facts: CardFacts; showFacts: CardFacts | null
  layout: CardLayout; notes: string; photos: { id: string; url: string | null; bytes: number }[]; previewUrl: string | null
  /** The poster of the show as it is now. */
  posterUrl?: string | null
}
export interface SaveRequest { saveId: string; cardId: string; showId: string | null; baseRevision: number; layout: CardLayout; notes: string; previewId: string; photoIds: string[] }
export interface SaveResult { saveId: string; cardId: string; revision: number; photoIds: string[] }

export type ErrorCode =
  | 'offline' | 'signed_out' | 'failed' | 'demo'
  | 'off' | 'not_found' | 'invalid' | 'revision' | 'conflict' | 'missing_photos' | 'not_attended' | 'card_exists' | 'member_full' | 'store_full' | 'too_large' | 'not_a_jpeg' | 'not_received' | 'too_many_waiting'

export class JournalError extends Error {
  readonly code: ErrorCode
  /** What the answer said besides: the present revision, the card there is, the photos to send again. */
  readonly detail: { revision?: number; cardId?: string; photoIds?: string[] }
  constructor(code: ErrorCode, detail: JournalError['detail'] = {}) {
    super(code)
    this.name = 'JournalError'
    this.code = code
    this.detail = detail
  }
}
export const codeOf = (error: unknown): ErrorCode => (error instanceof JournalError ? error.code : 'failed')

export interface JournalApi {
  journal: () => Promise<Journal>
  card: (id: string) => Promise<JournalCard>
  /** The member's card for one show, null when there is none. */
  cardOfShow: (showId: string) => Promise<CardSummary | null>
  /** The bytes of a picture, from an address the server gave. */
  picture: (url: string) => Promise<ArrayBuffer>
  sendPhoto: (photo: { photoId: string; cardId: string; kind: 'photo' | 'preview'; bytes: ArrayBuffer }) => Promise<void>
  save: (request: SaveRequest) => Promise<SaveResult>
  /** What became of a save whose answer did not arrive; null when it was not carried out. */
  saved: (saveId: string) => Promise<SaveResult | null>
  remove: (id: string, revision: number) => Promise<void>
  setView: (view: JournalView) => Promise<void>
}

const TIMEOUT_MS = 30_000
const SEND_TIMEOUT_MS = 90_000

async function ask(input: string, init: RequestInit = {}, timeout = TIMEOUT_MS): Promise<Response> {
  try {
    return await fetch(input, { cache: 'no-store', ...init, signal: AbortSignal.timeout(timeout) })
  } catch { throw new JournalError('offline') }
}

const REFUSALS = new Set<string>(['off', 'not_found', 'invalid', 'revision', 'conflict', 'missing_photos', 'not_attended', 'card_exists', 'member_full', 'store_full', 'too_large', 'not_a_jpeg', 'not_received', 'too_many_waiting'])
async function answer<T>(path: string, init?: RequestInit, timeout?: number): Promise<T> {
  const response = await ask(`/api/journal${path}`, init, timeout)
  const body = await response.json().catch(() => null) as Record<string, unknown> | null
  if (response.ok && body) return body as T
  if (response.status === 401) throw new JournalError('signed_out')
  // Without a connection the service worker answers in the server's place.
  if (response.status === 503 && body?.offline === true) throw new JournalError('offline')
  if (response.status === 413) throw new JournalError('too_large')
  const code = body?.code
  if (typeof code === 'string' && REFUSALS.has(code)) throw new JournalError(code as ErrorCode, { revision: numberIn(body, 'revision'), cardId: textIn(body, 'cardId'), photoIds: Array.isArray(body?.photoIds) ? body.photoIds.map(String) : undefined })
  if (body?.demo === true || code === 'demo') throw new JournalError('demo')
  throw new JournalError('failed')
}
const numberIn = (body: Record<string, unknown> | null, key: string) => (typeof body?.[key] === 'number' ? body[key] : undefined)
const textIn = (body: Record<string, unknown> | null, key: string) => (typeof body?.[key] === 'string' ? body[key] : undefined)
const json = (method: string, body: unknown): RequestInit => ({ method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })

export const serverJournal: JournalApi = {
  journal: () => answer(''),
  card: (id) => answer(`/${id}`),
  cardOfShow: async (showId) => (await answer<{ card: CardSummary | null }>(`/shows/${showId}`)).card,
  async picture(url) {
    // Not `no-store`: the picture is the same one the page already shows, and the address changes with every answer.
    const response = await ask(url, { cache: 'default', credentials: 'omit' })
    if (!response.ok) throw new JournalError('not_found')
    try { return await response.arrayBuffer() } catch { throw new JournalError('offline') }
  },
  async sendPhoto({ photoId, cardId, kind, bytes }) {
    const form = new FormData()
    form.append('photoId', photoId)
    form.append('cardId', cardId)
    form.append('kind', kind)
    form.append('file', new File([bytes], 'photo.jpg', { type: 'image/jpeg' }))
    await answer('/photos', { method: 'POST', body: form }, SEND_TIMEOUT_MS)
  },
  save: (request) => answer('/save', json('POST', request)),
  async saved(saveId) {
    const { done, result } = await answer<{ done: boolean; result?: SaveResult }>(`/saves/${saveId}`)
    return done && result ? result : null
  },
  async remove(id, revision) { await answer(`/${id}`, { ...json('DELETE', { revision }), keepalive: true }) },
  async setView(view) { await answer('/view', json('PUT', { view })) },
}
