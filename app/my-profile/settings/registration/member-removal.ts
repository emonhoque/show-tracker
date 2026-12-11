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
    show_costs: count, merch_items: count, merch_images: count, user_badges: count, user_artists: count, rsvps: count,
    ticket_status: count, ticket_private: count, attendance_selections: count, profile_photo: count,
  }),
  detach: z.object({ rsvps: count }),
  shared_shows: count,
  release_legacy_identities: count,
  retire_usernames: count,
  anonymise_invitations: count,
  anonymise_audit_events: count,
})

export type MemberRemovalPreview = z.infer<typeof removalPreviewSchema>

/** What the removal returns to the dialog. The profile photo address never leaves the server. */
export const removalResultSchema = z.object({
  status: z.literal('removed'),
  profile_photo_url: z.string().nullable().optional(),
})

export type RemoveMemberOutcome =
  | { removed: true }
  | { error: string; stale?: boolean; gone?: boolean }

/** The typed confirmation is the member's username, compared the way the database compares it: trimmed, case-insensitive. */
export function confirmationMatches(typed: string, expected: string) {
  return typed.trim().toLowerCase() === expected.trim().toLowerCase() && expected.trim().length > 0
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`

/** The impact lines shown before the administrator confirms. Pure, so the exact wording is testable. */
export function describeImpact(preview: MemberRemovalPreview) {
  const d = preview.delete
  const deleted = ['Account, profile and sign-in methods']
  if (d.profile_photo) deleted.push('Profile photo')
  if (d.show_costs) deleted.push(plural(d.show_costs, 'expense', 'expenses'))
  if (d.merch_items) deleted.push(plural(d.merch_items, 'merchandise record', 'merchandise records'))
  if (d.user_badges) deleted.push(plural(d.user_badges, 'achievement', 'achievements'))
  if (d.user_artists) deleted.push(plural(d.user_artists, 'followed artist', 'followed artists'))
  if (d.ticket_status || d.ticket_private) deleted.push(plural(d.ticket_status + d.ticket_private, 'ticket record', 'ticket records'))
  if (d.rsvps) deleted.push(plural(d.rsvps, 'RSVP made in this app', 'RSVPs made in this app'))
  if (d.attendance_selections) deleted.push(plural(d.attendance_selections, 'artist attendance choice', 'artist attendance choices'))
  const notes: string[] = []
  if (preview.detach.rsvps) notes.push(`${plural(preview.detach.rsvps, 'historical attendance record stays', 'historical attendance records stay')} in the show history under the original name, no longer linked to an account.`)
  if (preview.release_legacy_identities) notes.push(`${plural(preview.release_legacy_identities, 'historical identity becomes', 'historical identities become')} unclaimed again. Claiming one still needs an invitation from an administrator.`)
  if (preview.retire_usernames) notes.push(`${plural(preview.retire_usernames, 'username stays', 'usernames stay')} reserved for good. No one else can take it.`)
  if (preview.shared_shows) notes.push(`${plural(preview.shared_shows, 'show', 'shows')} will no longer count this member as going.`)
  if (preview.anonymise_invitations || preview.anonymise_audit_events) notes.push('Their email address and name are removed from the invitation and history records that remain.')
  return { deleted, notes }
}
