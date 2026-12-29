import type { AccessPerson, AccessStatus } from '@/app/api/admin/access/route'

export const TRY_AGAIN = 'Something went wrong. Try again.'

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

export async function findPeople(text: string, signal: AbortSignal): Promise<AccessPerson[]> {
  const response = await fetch(`/api/admin/access?find=${encodeURIComponent(text)}`, { cache: 'no-store', signal })
  if (!response.ok) throw new Error('The members could not be read. Try again.')
  return (await response.json() as { people: AccessPerson[] }).people
}

/** One member who has no permission yet. Null when there is none with this id. */
export async function readPerson(id: string, signal: AbortSignal): Promise<AccessPerson | null> {
  const response = await fetch(`/api/admin/access?member=${encodeURIComponent(id)}`, { cache: 'no-store', signal })
  if (response.status === 404) return null
  if (!response.ok) throw new Error(TRY_AGAIN)
  return (await response.json() as { person: AccessPerson }).person
}
