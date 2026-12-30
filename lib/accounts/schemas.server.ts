import 'server-only'
import { z } from 'zod'
import type { HeldConnection, SignInMethods } from '@/lib/accounts/methods'
import type { AccountStatus } from '@/lib/accounts/status'

// The answers of the database about an account, checked before a page uses them. Apart from the types, so that no page loads zod for them.

const instant = z.iso.datetime({ offset: true })

export const accountStatusSchema: z.ZodType<AccountStatus> = z.object({
  suspended: z.boolean(),
  deletion: z.object({ due_at: instant, by_member: z.boolean(), waits: z.boolean(), held: z.enum(['suspension', 'restored']).nullish().transform((held) => held ?? null) }).nullable(),
  appeal: z.object({ state: z.enum(['open', 'resolved', 'declined']), message: z.string(), sent_at: instant, answer: z.string().nullable(), answered_at: instant.nullable() }).nullable(),
  can_appeal: z.boolean(),
  journal_photos: z.boolean(),
})

export const signInMethodsSchema: z.ZodType<SignInMethods> = z.object({
  on: z.boolean(),
  password: z.boolean(),
  connections: z.array(z.object({ provider: z.enum(['google', 'discord']), email: z.string().nullable(), name: z.string().nullable(), connected_at: z.string() })),
})

export const heldConnectionSchema: z.ZodType<HeldConnection> = z.object({ provider: z.enum(['google', 'discord']), email: z.string().nullable(), name: z.string().nullable() })
