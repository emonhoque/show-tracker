import { z } from 'zod'
import { getTicketProvider, isTicketProviderKey, type TicketProvider } from '@/lib/ticket-providers'

/*
 * Phase 4A ticket domain. Three independent concepts: RSVP (planning to go), ticket status (access secured)
 * and attendance (a past Going RSVP). Nothing in this file reads or changes an RSVP, an expense or attendance.
 */

/** The two stored states. "Unspecified" is the absence of a status. */
export type TicketStatus = 'secured' | 'not_yet'
export const TICKET_STATUSES = ['secured', 'not_yet'] as const

/** How a member holds a ticket when it is not through a provider's account. Private to the member. */
export type AccessMethod = 'email' | 'physical' | 'guest_list' | 'other'
export const ACCESS_METHODS: ReadonlyArray<{ value: AccessMethod; label: string }> = [
  { value: 'email', label: 'Email' },
  { value: 'physical', label: 'Physical ticket' },
  { value: 'guest_list', label: 'Guest list' },
  { value: 'other', label: 'Other' },
]

export const ticketStatusLabel: Record<TicketStatus, string> = { secured: 'Ticket secured', not_yet: 'Ticket not yet secured' }

/** The signed-in member's own ticket record for one show (private; never sent to other members). */
export interface MyTicket {
  status: TicketStatus | null
  /** A personal provider registry key that overrides the show's official provider. */
  providerOverride: string | null
  accessMethod: AccessMethod | null
  /**
   * True once the one-time question was answered, dismissed or settled by a manual edit, and until an explicit
   * Not Going reopens it (DEC-129). Private details can exist while this is false.
   */
  questionResolved: boolean
}

export const noTicket: MyTicket = { status: null, providerOverride: null, accessMethod: null, questionResolved: false }

export interface TicketStatusRow { user_id: string; status: string }
export interface TicketPrivateRow { question_state: string; provider_override: string | null; access_method: string | null }

/** PostgREST embeds appended to a `shows` select. The private relation's RLS returns only the caller's row. */
export const TICKET_EMBEDS = 'show_ticket_status(user_id, status), show_ticket_private(question_state, provider_override, access_method)'

const isStatus = (value: unknown): value is TicketStatus => value === 'secured' || value === 'not_yet'
const isAccess = (value: unknown): value is AccessMethod => ACCESS_METHODS.some((method) => method.value === value)

/** The caller's own record from an embedded read. Shared rows of other members are ignored. */
export function myTicketFrom(
  statuses: readonly TicketStatusRow[] | null | undefined,
  privateRows: readonly TicketPrivateRow[] | null | undefined,
  viewerId: string,
): MyTicket {
  const status = statuses?.find((row) => row.user_id === viewerId)?.status
  const details = privateRows?.[0]
  const access = details?.access_method
  return {
    status: isStatus(status) ? status : null,
    providerOverride: details?.provider_override ?? null,
    accessMethod: isAccess(access) ? access : null,
    // A private row can exist with the question unresolved ('reopened' by Not Going). Only these two states resolve it.
    questionResolved: details?.question_state === 'answered' || details?.question_state === 'dismissed',
  }
}

/**
 * The member's own show state after an RSVP is saved. Explicitly selecting Not Going resets the shared ticket status
 * to Unspecified (DEC-126): the server does the same in the RSVP's own transaction, so this only mirrors a committed
 * result and must run after a successful save. DEC-129 extends the same reset to the one-time question, so the next
 * Going asks again. Every other change, including clearing the RSVP, keeps the status and the question state.
 * Private provider and access method are never touched.
 */
export function afterRsvp<T extends { myStatus?: 'going' | 'maybe' | 'not_going' | null; myTicket?: MyTicket }>(
  show: T,
  status: 'going' | 'maybe' | 'not_going' | null,
): T {
  const resets = status === 'not_going' && show.myTicket && (show.myTicket.status !== null || show.myTicket.questionResolved)
  return { ...show, myStatus: status, ...(resets ? { myTicket: { ...show.myTicket, status: null, questionResolved: false } } : {}) }
}

/** Community-visible status by member id, from an embedded read. Only the approved status is carried. */
export function ticketStatusByMember(statuses: readonly TicketStatusRow[] | null | undefined): Map<string, TicketStatus> {
  const map = new Map<string, TicketStatus>()
  for (const row of statuses ?? []) if (isStatus(row.status)) map.set(row.user_id, row.status)
  return map
}

/** The provider that applies to the member: their private override, else the show's official provider. */
export function effectiveProvider(
  show: { ticket_provider?: string | null },
  ticket: MyTicket | null | undefined,
): { provider: TicketProvider; source: 'override' | 'show' } | null {
  const override = getTicketProvider(ticket?.providerOverride)
  if (override) return { provider: override, source: 'override' }
  const official = getTicketProvider(show.ticket_provider)
  return official ? { provider: official, source: 'show' } : null
}

function purchaseUrl(url: string | null | undefined): string | null {
  if (!url) return null
  try {
    const { protocol } = new URL(url)
    return protocol === 'https:' || protocol === 'http:' ? url : null
  } catch {
    return null
  }
}

export interface TicketAction {
  href: string
  /** Visible label; always says what the destination really is. */
  label: string
  kind: 'purchase' | 'access'
}

/**
 * What the existing Tickets button does for this member, or null when there is nothing honest to open.
 *   Unspecified / not yet secured -> the show's purchase URL ("Tickets" / "Buy tickets").
 *   Secured -> the member's provider (override first, then the show's) destination from the registry:
 *              "Open tickets" only where it is a ticket list, otherwise "Open <provider>".
 *   Secured with a non-provider access method, or with no known provider -> the purchase URL if it exists,
 *              labelled "Ticket page" (it opens the event's ticket page, not a ticket).
 */
export function ticketAction(
  show: { ticket_url?: string | null; ticket_provider?: string | null },
  ticket: MyTicket | null | undefined,
): TicketAction | null {
  const purchase = purchaseUrl(show.ticket_url)
  if (ticket?.status === 'secured') {
    if (!ticket.accessMethod) {
      const applies = effectiveProvider(show, ticket)
      if (applies) {
        const { name, destination } = applies.provider
        return { href: destination.url, label: destination.kind === 'ticket-list' ? 'Open tickets' : `Open ${name}`, kind: 'access' }
      }
    }
    return purchase ? { href: purchase, label: 'Ticket page', kind: 'access' } : null
  }
  if (!purchase) return null
  return { href: purchase, label: ticket?.status === 'not_yet' ? 'Buy tickets' : 'Tickets', kind: 'purchase' }
}

/** Short private description of where the ticket is, for the member's own status line. */
export function ticketHolding(show: { ticket_provider?: string | null }, ticket: MyTicket): string | null {
  if (ticket.accessMethod) return ACCESS_METHODS.find((method) => method.value === ticket.accessMethod)?.label ?? null
  return effectiveProvider(show, ticket)?.provider.name ?? null
}

/** Accessible name and visible tooltip text for a community indicator. */
export const communityTicketLabel: Record<TicketStatus, string> = {
  secured: 'Ticket secured',
  not_yet: 'Ticket not yet secured',
}

// --- Request validation (shared by routes and tests) ---------------------------------------------------------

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
