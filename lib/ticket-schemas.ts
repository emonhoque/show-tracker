// Request validation for tickets. Kept apart from lib/tickets.ts, which show cards import, so they do not download zod.
import { z } from 'zod'
import { isTicketProviderKey } from '@/lib/ticket-providers'
import { TICKET_STATUSES } from '@/lib/tickets'

const providerKey = z.string().trim().refine(isTicketProviderKey, 'Unknown ticketing provider')

export const ticketEditSchema = z.object({
  status: z.enum(TICKET_STATUSES).nullable(),
  providerOverride: providerKey.nullable(),
  accessMethod: z.enum(['email', 'physical', 'guest_list', 'other']).nullable(),
}).strict().refine((value) => !(value.providerOverride && value.accessMethod), 'Choose a provider or another way, not both')

export const ticketQuestionSchema = z.object({ answer: z.enum(['yes', 'not_yet', 'dismiss']) }).strict()

/** Empty string or missing means "no provider"; anything else must be a registered key. */
export const showProviderSchema = z.union([z.literal(''), z.null(), z.undefined(), providerKey])
  .transform((value) => (value ? value.trim() : null))
