import { z } from 'zod'
import { uuidParam } from '@/lib/api-schemas'
import { COST_CATEGORIES, MAX_AMOUNT_MINOR, leastAmount } from '@/lib/costs'

// The one contract of a saved batch of expenses, for a show (MIG-047) and for a whole festival (MIG-089). The database functions check the
// same rules again. A ticket may be free (MIG-144); every other expense is more than zero.
const category = z.enum(COST_CATEGORIES.map((c) => c.value) as [string, ...string[]])
const amount = z.number().int().min(0).max(MAX_AMOUNT_MINOR)
const note = z.string().max(500).nullable().optional().transform((value) => (value ? value.trim().slice(0, 200) || null : null))
const enough = (item: { category: string; amount_minor: number }) => item.amount_minor >= leastAmount(item.category)

export const expenseBatchSchema = z.object({
  expected: z.array(z.object({ id: uuidParam, updated_at: z.string().min(1).max(64) })).max(500),
  inserts: z.array(z.object({ category, amount_minor: amount, note }).refine(enough)).max(200).default([]),
  updates: z.array(z.object({ id: uuidParam, category, amount_minor: amount, note }).refine(enough)).max(200).default([]),
  deletes: z.array(uuidParam).max(200).default([]),
}).refine((body) => body.inserts.length + body.updates.length + body.deletes.length <= 200, 'Too many changes at once')

export const BATCH_REFUSED = 'Each expense needs a category and an amount greater than zero. Only a ticket can be free.'
