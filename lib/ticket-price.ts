import type { CostRecord } from '@/lib/costs'
import { festivalEditions } from '@/lib/show-lifecycle'

/*
 * "What did your ticket cost?" (FT-0062): asked when a member says their ticket is secured, and after the review of the show as the
 * fallback. One rule for both: never when a ticket is already among the member's own expenses. The answer is an ordinary expense, saved by
 * the expense editor's own route, and only the member can read it.
 */

export interface TicketPriceQuestion {
  /** Where the answer is saved: the member's own expenses of the show, or of the festival. */
  endpoint: string
  name: string
  festival: boolean
  /** What was there when the question was decided: the save is refused when it has changed since, so nothing is recorded twice. */
  costs: ReadonlyArray<Pick<CostRecord, 'id' | 'category' | 'updated_at'>>
}

/** How the question reaches the server: the network, or a stand-in in a test or the UI kit. */
export type ExpenseRequest = (url: string, init?: RequestInit) => Promise<Pick<Response, 'ok' | 'status' | 'json'>>

interface FestivalDay { id: string; date_time: string }
type TicketCost = Pick<CostRecord, 'id' | 'category' | 'created_at' | 'updated_at'>

/**
 * The days of this show's edition, and the moment before which a festival-wide expense belongs to an earlier one: a festival group holds
 * every year's days, so last year's pass must not silence this year's question.
 */
export function editionOf(showId: string, days: readonly FestivalDay[]): { dayIds: string[]; since: string | null } {
  const editions = festivalEditions(days)
  const index = editions.findIndex((edition) => edition.some((day) => day.id === showId))
  if (index < 0) return { dayIds: [showId], since: null }
  return { dayIds: editions[index].map((day) => day.id), since: editions[index - 1]?.at(-1)?.date_time ?? null }
}

/** Whether a festival's pass is already recorded: with the festival, or with a day of this edition. */
export const passRecorded = (festivalCosts: readonly TicketCost[], dayCosts: readonly Pick<TicketCost, 'category'>[], since: string | null) =>
  dayCosts.some((cost) => cost.category === 'ticket') ||
  festivalCosts.some((cost) => cost.category === 'ticket' && (since === null || Date.parse(cost.created_at) > Date.parse(since)))

/** Asks the server whether to ask. Null when the ticket is recorded already, or when that could not be found out. Never throws. */
export async function readTicketPriceQuestion(showId: string, request: ExpenseRequest = fetch): Promise<TicketPriceQuestion | null> {
  try {
    const response = await request(`/api/shows/${showId}/ticket/price`, { cache: 'no-store' })
    if (!response.ok) return null
    const { question } = await response.json() as { question?: TicketPriceQuestion | null }
    return question ?? null
  } catch {
    return null
  }
}
