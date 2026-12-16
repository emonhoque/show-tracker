import { z } from 'zod'

// Historical records of a member (MIG-063): the shapes the administrator functions return and the wording shared by the server
// actions and the dialog. No server-only imports, so the client component can use the types and the pure helpers. Counts only:
// no amount, note or ticket detail ever reaches the administrator.

const count = z.number().int().nonnegative()
const digest = z.string().regex(/^[0-9a-f]{64}$/)
const records = z.object({ rsvps: count, show_costs: count, merch_items: count, user_badges: count, user_artists: count })
export type HistoryRecords = z.infer<typeof records>

const RELEASE_BLOCKERS = {
  not_associated: 'No longer associated with this member.',
  reconciled: 'Achievements have been worked out from this history, so it can’t be released here.',
  awards: 'This member has earned achievements since it was added, so it can’t be released here.',
  changed: 'Records from this history have been edited, so it can’t be released here.',
  member_details: 'This member has added ticket or attendance details to these shows, so it can’t be released here.',
} as const

export const heldIdentitySchema = z.object({
  id: z.uuid(),
  name: z.string(),
  authority: z.enum(['administrator', 'invitation']),
  records,
  blocker: z.enum(Object.keys(RELEASE_BLOCKERS) as [keyof typeof RELEASE_BLOCKERS]).nullable(),
  digest,
})
export type HeldIdentity = z.infer<typeof heldIdentitySchema>
export const memberHistorySchema = z.object({ status: z.literal('ok'), identities: z.array(heldIdentitySchema) })

export const associationPreviewSchema = z.object({
  status: z.literal('ok'),
  digest,
  blocked: z.enum(['self', 'claimed_by_another', 'already_associated']).nullable(),
  confirm_with: z.string().min(1).max(60),
  has_username: z.boolean(),
  identities: z.array(z.object({ id: z.uuid(), name: z.string(), state: z.enum(['unclaimed', 'this_member', 'another_account']) })),
  attach: records,
  own_answers_kept: count,
})
export type AssociationPreview = z.infer<typeof associationPreviewSchema>

export const associationResultSchema = z.object({ status: z.literal('associated'), identities: count, attached: records, unattached_duplicates: count })
export const releaseResultSchema = z.object({ status: z.literal('released'), records })

/** `unknown`: the answer was lost, so the change may have been made. Both changes are safe to look up again, so the dialog reloads. */
export type HistoryOutcome = { done: true } | { error: string; stale?: boolean; unknown?: boolean }

export const UNKNOWN_HISTORY_MESSAGE = 'We could not confirm whether that finished. The list shows what is associated now.'

export const releaseBlockerText = (blocker: keyof typeof RELEASE_BLOCKERS) => RELEASE_BLOCKERS[blocker]

export const ASSOCIATION_BLOCKED = {
  self: 'You can’t associate records with your own account. Ask another administrator.',
  claimed_by_another: 'One of these names already belongs to another account.',
  already_associated: 'These names are already associated with this member.',
} as const

/** "3 attendance records, 1 expense", or "No records". */
export function describeRecords(value: HistoryRecords): string {
  const words: [keyof HistoryRecords, string, string][] = [
    ['rsvps', 'attendance record', 'attendance records'], ['show_costs', 'expense', 'expenses'],
    ['merch_items', 'merchandise record', 'merchandise records'], ['user_badges', 'achievement', 'achievements'],
    ['user_artists', 'followed artist', 'followed artists'],
  ]
  return words.flatMap(([key, one, many]) => (value[key] ? [`${value[key]} ${value[key] === 1 ? one : many}`] : [])).join(', ') || 'No records'
}
