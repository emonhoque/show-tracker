import { z } from 'zod'
import { trustedAvatarUrl } from '@/lib/avatar-url'

const instant = z.iso.datetime({ offset: true })

/** An appeal as a full administrator reads it (public.admin_appeals, MIG-173), with the decision it is about. */
export const appealSchema = z.object({
  id: z.uuid(),
  user_id: z.uuid(),
  name: z.string(),
  username: z.string().nullable(),
  avatar_url: z.string().nullish().transform((value) => trustedAvatarUrl(value)),
  about: z.enum(['suspension', 'deletion']),
  message: z.string(),
  state: z.enum(['open', 'resolved', 'declined']),
  sent_at: instant,
  answer: z.string().nullable(),
  answered_at: instant.nullable(),
  answered_by: z.string().nullable(),
  /** Null once the decision was taken back. */
  decided_at: instant.nullable(),
  decided_by: z.string().nullable(),
  decision_reason: z.string().nullable(),
  due_at: instant.nullable(),
})
export type Appeal = z.infer<typeof appealSchema>
export const appealListSchema = z.object({ open: z.number().int().nonnegative(), appeals: z.array(appealSchema) })
export type AppealList = z.infer<typeof appealListSchema>

/** What an account is, beside active (private.account_condition). */
export const conditionSchema = z.object({
  suspended_at: instant.optional(),
  deletion: z.object({ due_at: instant, by_member: z.boolean(), waits: z.boolean(), held: z.enum(['suspension', 'restored']).nullish(), failed: z.boolean().nullish(),
    /** Locked by hand and not suspended: they cannot sign in to keep their account. */
    locked: z.boolean().nullish() }).optional(),
  appeal: z.uuid().optional(),
  joined: z.literal(true).optional(),
})
export type AccountCondition = z.infer<typeof conditionSchema>
