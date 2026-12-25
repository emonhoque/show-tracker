import { z } from 'zod'

// Member removal (Bundle 4, B-112): the shapes the two administrator functions return, and the wording rules shared by the server actions
// and the dialog. No server-only imports, so the client component can use the types and the pure helpers.

const count = z.number().int().nonnegative()

export const removalPreviewSchema = z.object({
  status: z.literal('ok'),
  digest: z.string().regex(/^[0-9a-f]{64}$/),
  blocked: z.enum(['self', 'last_admin']).nullable(),
  is_admin: z.boolean(),
  confirm_with: z.string().min(1).max(60),
  has_username: z.boolean(),
  delete: z.object({
    show_costs: count, show_costs_claimed: count, merch_items: count, merch_claimed: count, merch_images: count, user_badges: count, user_artists: count, rsvps: count,
    ticket_status: count, ticket_private: count, attendance_selections: count, profile_photo: count,
  }),
  detach: z.object({ rsvps: count }),
  shared_shows: count,
  release_legacy_identities: count,
  retire_usernames: count,
  anonymise_invitations: count,
  anonymise_audit_events: count,
  // Counts of private member data that goes with the account (WS-Q). Optional so a preview from an older database still reads.
  also_removed: z.object({
    goals: count, bucket_list: count, explore_progress: count, companion_items: count, festival_costs: count, attendance_reviews: count,
    notifications: count, push_devices: count, calendar_feed: count,
  }).partial().optional(),
})

export type MemberRemovalPreview = z.infer<typeof removalPreviewSchema>

/** What the removal returns to the dialog. The profile photo address never leaves the server. */
export const removalResultSchema = z.object({
  status: z.literal('removed'),
  profile_photo_url: z.string().nullable().optional(),
})

/**
 * What the administrator is told. `removed` is the database's own confirmation (`photoNotDeleted`: the account is gone, only the stored
 * profile photo file could not be deleted afterwards). `error` without `unknown` is a CONFIRMED rejection: the database reported a failed
 * statement, the transaction rolled back and nothing changed. `unknown` means the answer never arrived or could not be read, so the
 * removal may have committed; the administrator must look at the member list before trying again.
 */
export type RemoveMemberOutcome =
  | { removed: true; photoNotDeleted?: true }
  | { error: string; stale?: boolean; gone?: boolean; unknown?: false }
  | { error: string; unknown: true }

export const UNKNOWN_REMOVAL_MESSAGE =
  'We could not confirm whether the removal finished. Do not try again yet. Refresh the member list and check whether this member is still there. If they are, open Remove member again and review what it shows.'

// SQLSTATEs that do not prove the removal rolled back, although PostgreSQL raised them. By class: connection exceptions (08, which includes
// 08007 transaction resolution unknown), insufficient resources (53), operator intervention (57: shutdown, crash, cancel) and system errors
// (58). And one exact code: 40003 statement completion unknown, the only member of the rollback class 40 that says the outcome is not known
// (40000, 40001, 40002 and 40P01 are definite rollbacks). Any other code raised by the database, internal errors (XX) included, is a
// statement that failed inside the transaction, which then aborted; a session ended by a timeout (25P03, 25P04) aborts it too.
const UNPROVEN_CLASSES = ['08', '53', '57', '58']
const UNPROVEN_CODES = ['40003']

/**
 * True when the error proves the removal did not commit: PostgREST relays a SQLSTATE that PostgreSQL raised, so the statement failed and
 * the transaction rolled back. A missing or malformed code (a dropped connection, a gateway timeout, a lost response), PostgREST's own
 * errors (PGRST...) and the codes listed above prove nothing: the transaction may have committed before the answer was lost.
 */
export function removalRejectionIsConfirmed(error: { code?: unknown } | null | undefined) {
  const code = typeof error?.code === 'string' ? error.code : ''
  if (!/^[0-9A-Z]{5}$/.test(code) || code.startsWith('PGRST')) return false
  return !UNPROVEN_CODES.includes(code) && !UNPROVEN_CLASSES.includes(code.slice(0, 2))
}

/** The typed confirmation is the member's username, compared the way the database compares it: trimmed, case-insensitive. */
export function confirmationMatches(typed: string, expected: string) {
  return typed.trim().toLowerCase() === expected.trim().toLowerCase() && expected.trim().length > 0
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`

/** The impact lines shown before the administrator confirms. Pure, so the exact wording is testable. */
export function describeImpact(preview: MemberRemovalPreview) {
  const d = preview.delete
  const deleted = ['Account, profile and sign-in methods']
  const claimed = (n: number) => (n > 0 ? ` (${n} claimed from the historical records)` : '')
  if (d.profile_photo) deleted.push('Profile photo')
  if (d.show_costs) deleted.push(plural(d.show_costs, 'expense', 'expenses') + claimed(d.show_costs_claimed))
  if (d.merch_items) deleted.push(plural(d.merch_items, 'merchandise record', 'merchandise records') + claimed(d.merch_claimed))
  if (d.user_badges) deleted.push(plural(d.user_badges, 'achievement', 'achievements'))
  if (d.user_artists) deleted.push(plural(d.user_artists, 'followed artist', 'followed artists'))
  if (d.ticket_status || d.ticket_private) deleted.push(plural(d.ticket_status + d.ticket_private, 'ticket record', 'ticket records'))
  if (d.rsvps) deleted.push(plural(d.rsvps, 'RSVP made in this app', 'RSVPs made in this app'))
  if (d.attendance_selections) deleted.push(plural(d.attendance_selections, 'artist attendance choice', 'artist attendance choices'))
  const a = preview.also_removed
  if (a?.goals) deleted.push(plural(a.goals, 'goal', 'goals'))
  if (a?.bucket_list) deleted.push(plural(a.bucket_list, 'bucket-list artist', 'bucket-list artists'))
  if (a?.explore_progress) deleted.push(plural(a.explore_progress, 'guide progress record', 'guide progress records'))
  if (a?.companion_items) deleted.push(plural(a.companion_items, 'concert-day item', 'concert-day items'))
  if (a?.festival_costs) deleted.push(plural(a.festival_costs, 'festival expense', 'festival expenses'))
  if (a?.attendance_reviews) deleted.push(plural(a.attendance_reviews, 'attendance review', 'attendance reviews'))
  if (a?.notifications) deleted.push(plural(a.notifications, 'notification', 'notifications'))
  if (a?.push_devices) deleted.push(plural(a.push_devices, 'notification device', 'notification devices'))
  if (a?.calendar_feed) deleted.push('Calendar feed link')
  const notes: string[] = []
  if (preview.detach.rsvps) notes.push(`${plural(preview.detach.rsvps, 'historical attendance record stays', 'historical attendance records stay')} in the show history under the original name, no longer linked to an account.`)
  if (preview.release_legacy_identities) notes.push(`${plural(preview.release_legacy_identities, 'historical identity becomes', 'historical identities become')} unclaimed again. Only an administrator’s approval can attach one to an account again.`)
  if (preview.retire_usernames) notes.push(`${plural(preview.retire_usernames, 'username stays', 'usernames stay')} reserved for good. No one else can take it.`)
  if (preview.shared_shows) notes.push(`${plural(preview.shared_shows, 'show', 'shows')} will no longer count this member as going.`)
  if (preview.anonymise_invitations || preview.anonymise_audit_events) notes.push('Their email address and name are removed from the invitation and history records that remain.')
  notes.push('Any unused invitation for their email address is revoked.')
  // Said once, plainly, because it is the part that surprises: nothing the member spent or bought is kept, claimed history included.
  const permanent = d.show_costs || d.merch_items
    ? 'Their expenses and merchandise are deleted permanently, including any claimed from the historical records. They are not kept under the old name, and they cannot be restored.'
    : null
  return { deleted, notes, permanent }
}
