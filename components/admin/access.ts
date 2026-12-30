import { useCallback, useEffect, useRef, useState } from 'react'
import type { AccessPerson, AccessStatus, PeoplePage } from '@/app/api/admin/access/route'
import { failureText } from '@/lib/failure-text'

export const TRY_AGAIN = 'Something went wrong. Try again.'
const NOT_LOADED = 'Members could not be loaded. Try again.'

/** A refusal with the server's own sentence; `stale` when somebody else changed the same thing meanwhile. */
export class AccessError extends Error {
  constructor(message: string, readonly stale: boolean) { super(message) }
}

export async function changeAccess(change: object): Promise<void> {
  const response = await fetch('/api/admin/access', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(change) })
  if (response.ok) return
  const answer = await response.json().catch(() => ({})) as { error?: string; stale?: boolean }
  throw new AccessError(answer.error ?? TRY_AGAIN, answer.stale === true)
}

export async function readAccess(signal: AbortSignal): Promise<AccessStatus | null> {
  const response = await fetch('/api/admin/access', { cache: 'no-store', signal })
  const data = response.ok ? await response.json() as AccessStatus : null
  return data?.features ? data : null
}

/** One member who has no permission yet. Null when there is none with this id. */
export async function readPerson(id: string, signal: AbortSignal): Promise<AccessPerson | null> {
  const response = await fetch(`/api/admin/access?member=${encodeURIComponent(id)}`, { cache: 'no-store', signal })
  if (response.status === 404) return null
  if (!response.ok) throw new Error(TRY_AGAIN)
  return (await response.json() as { person: AccessPerson }).person
}

async function findPeople(text: string, offset: number, signal: AbortSignal): Promise<PeoplePage> {
  const response = await fetch(`/api/admin/access?${new URLSearchParams({ find: text, offset: String(offset) })}`, { cache: 'no-store', signal })
  if (!response.ok) throw new Error(NOT_LOADED)
  return await response.json() as PeoplePage
}

export interface People {
  /** What was read for `text`; null before the first answer. */
  people: AccessPerson[] | null
  total: number
  /** The text the list belongs to. While it is another one than asked for, the answer is on its way. */
  text: string
  error: string
  loading: boolean
  /** The next page, or the same one again after a failure. */
  more: () => void
}

/** The members whose name or username matches, a page at a time. Nothing is read while `enabled` is false. */
export function usePeople(text: string, enabled = true): People {
  const asked = text.trim()
  const [read, setRead] = useState<{ text: string; people: AccessPerson[]; total: number } | null>(null)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const request = useRef<AbortController | null>(null)
  const load = useCallback((offset: number) => {
    request.current?.abort()
    const mine = request.current = new AbortController()
    setLoading(true)
    setError('')
    findPeople(asked, offset, mine.signal)
      .then(({ people, total }) => {
        if (mine.signal.aborted) return
        // Somebody who joined or left between two pages moves the others: nobody is listed twice.
        setRead((now) => ({ text: asked, total, people: offset && now ? [...now.people, ...people.filter(({ id }) => !now.people.some((one) => one.id === id))] : people }))
        setLoading(false)
      })
      .catch((caught) => { if (!mine.signal.aborted) { setError(failureText(caught, NOT_LOADED)); setLoading(false) } })
  }, [asked])
  const known = read?.text === asked
  useEffect(() => {
    if (!enabled || known) return
    const wait = window.setTimeout(() => load(0), asked ? 200 : 0)
    return () => window.clearTimeout(wait)
  }, [enabled, known, asked, attempt, load])
  useEffect(() => () => request.current?.abort(), [])
  return { people: read?.people ?? null, total: read?.total ?? 0, text: read?.text ?? '', error, loading: loading || (enabled && !known && !error), more: () => (known ? load(read.people.length) : setAttempt((n) => n + 1)) }
}
