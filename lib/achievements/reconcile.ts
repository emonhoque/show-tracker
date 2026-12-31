import 'server-only'

import { createSupabaseAdminClient } from '@/lib/supabase/admin'
import { evaluateAndUnlockBadges } from '@/lib/badges'
import { idChunks, logStatisticsError, readAll } from '@/lib/statistics-read'

// ---------------------------------------------------------------------------
// Historical reconciliation (Bundle 2, DEC-358; B-90 requirements 4 and 6).
//
// V1 awards are not imported. When a member's approved historical identity has been claimed, the existing evaluator
// recomputes every achievement from their complete history with the current rules and dates each one by the records
// (lib/badges.ts, lib/achievements/corrections.ts). This module only decides WHEN, and who else is affected:
//
//   1. the identities a member owns that no reconciliation has covered yet (private.legacy_reconciliations, MIG-055);
//   2. the member, evaluated with those identities' link applied (history awards are recorded silently, live awards are
//      announced, awards earned only through a double count are archived);
//   3. every other member who was Going to a show where the claimed identity and the claimant's own account both said
//      Going, because counting that person once can change their result (B-90 requirement 4);
//   4. only when all of that succeeded, the identities are marked covered. A failure marks nothing, so the next call
//      repeats the idempotent work; the member is never blocked, and ordinary evaluation keeps working meanwhile (it
//      records history silently as well, so a failed or late reconciliation can never announce an old award).
//
// Claim order cannot change a result: counting reads the one verified relation (lib/achievements/going.ts), and a late
// claim reconciles the claimant and the affected co-attendees the same way an early one does.
// ---------------------------------------------------------------------------

// One client per use: a service-role client is never cached at module level (DR-142, AGENT-RULES §7).
const db = () => createSupabaseAdminClient()

export interface ReconcileResult {
  status: 'nothing' | 'completed' | 'incomplete' | 'unavailable'
  /** Identities this call covered. */
  identities: number
  /** Other members re-evaluated because of a double-counted show. */
  coAttendees: number
  /** Evaluations that failed; the identities stay pending. */
  failures: number
}

const idle: ReconcileResult = { status: 'nothing', identities: 0, coAttendees: 0, failures: 0 }
const missing = (error: { code?: string } | null) => error?.code === 'PGRST202' || error?.code === '42883'

/** The member's claimed identities no reconciliation has covered. Null before MIG-055 exists. */
export async function pendingIdentities(userId: string): Promise<string[] | null> {
  const { data, error } = await db().rpc('pending_legacy_reconciliation', { p_user: userId })
  if (missing(error)) return null
  if (error) throw new Error('Could not read pending reconciliations', { cause: error })
  return Array.isArray(data) ? data.filter((id): id is string => typeof id === 'string') : []
}

/**
 * Members, other than the claimant, who were Going to a show where an identity that has now been linked to the claimant
 * and the claimant's own account both said Going. The identity's RSVP stays unattached at such a show (the claim never
 * attaches a second RSVP to one account for one show), so it is exactly where one person was counted twice.
 */
async function affectedCoAttendees(userId: string, identityIds: readonly string[]): Promise<string[]> {
  const names: string[] = []
  for (const chunk of idChunks([...identityIds])) {
    const identities = await readAll<{ id: string; legacy_name: string }>((from, to) => db().from('legacy_identities')
      .select('id, legacy_name', { count: 'exact' }).in('id', chunk).order('id').range(from, to), (row) => row.id)
    names.push(...identities.map((identity) => identity.legacy_name))
  }
  const duplicated = new Set<string>()
  for (const chunk of idChunks(names)) {
    for (const row of await readAll<{ id: string; show_id: string }>((from, to) => db().from('rsvps')
      .select('id, show_id', { count: 'exact' }).in('name', chunk).is('user_id', null).eq('status', 'going')
      .order('id').range(from, to), (row) => row.id)) duplicated.add(row.show_id)
  }
  const sharedShows: string[] = []
  for (const chunk of idChunks([...duplicated])) {
    for (const row of await readAll<{ id: string; show_id: string }>((from, to) => db().from('rsvps')
      .select('id, show_id', { count: 'exact' }).in('show_id', chunk).eq('user_id', userId).eq('status', 'going')
      .order('id').range(from, to), (row) => row.id)) sharedShows.push(row.show_id)
  }
  const others = new Set<string>()
  for (const chunk of idChunks(sharedShows)) {
    for (const row of await readAll<{ id: string; user_id: string }>((from, to) => db().from('rsvps')
      .select('id, user_id', { count: 'exact' }).in('show_id', chunk).eq('status', 'going').not('user_id', 'is', null)
      .order('id').range(from, to), (row) => row.id)) if (row.user_id !== userId) others.add(row.user_id)
  }
  return [...others].sort()
}

const inFlight = new Map<string, Promise<ReconcileResult>>()

async function reconcile(userId: string, now: Date): Promise<ReconcileResult> {
  const pending = await pendingIdentities(userId)
  if (pending === null) return { ...idle, status: 'unavailable' }
  if (pending.length === 0) return idle
  let failures = 0
  // The claimant first: their own collection is what they will look at.
  try {
    await evaluateAndUnlockBadges(userId, undefined, now, 'badges', { archiveDoubleCounts: true })
  } catch {
    failures++
  }
  const coAttendees = failures === 0 ? await affectedCoAttendees(userId, pending) : []
  for (const memberId of coAttendees) {
    try {
      await evaluateAndUnlockBadges(memberId, undefined, now, 'badges', { archiveDoubleCounts: true })
    } catch {
      failures++
    }
  }
  if (failures > 0) return { status: 'incomplete', identities: 0, coAttendees: coAttendees.length, failures }
  const { error } = await db().rpc('mark_legacy_reconciled', { p_user: userId, p_identity_ids: pending })
  if (error) {
    logStatisticsError('historical reconciliation marker', error)
    return { status: 'incomplete', identities: 0, coAttendees: coAttendees.length, failures: 1 }
  }
  return { status: 'completed', identities: pending.length, coAttendees: coAttendees.length, failures: 0 }
}

/**
 * Brings one member's achievements up to date with the identities they have claimed. Idempotent and safe to repeat or run
 * concurrently: evaluation only adds what is missing, and the marker is written last. Never throws: a failure is logged
 * and leaves the member pending, and a member who has nothing pending costs one indexed read.
 */
export function reconcileHistoricalAchievements(userId: string, now: Date = new Date()): Promise<ReconcileResult> {
  const running = inFlight.get(userId)
  if (running) return running
  const promise = reconcile(userId, now).catch((error): ReconcileResult => {
    logStatisticsError('historical reconciliation', error)
    return { status: 'incomplete', identities: 0, coAttendees: 0, failures: 1 }
  })
  inFlight.set(userId, promise)
  const release = () => { inFlight.delete(userId) }
  promise.then(release, release)
  return promise
}
