// FT-0058: the member who added a show may delete it within 60 minutes unless another member has a record on it. Pure and
// client-safe. The database (public.delete_my_show, MIG-088) decides every case; this file holds the shared wording and the
// small shapes the server reads attach to a show. Deleting always moves the show to the recycling bin (FT-0304).

/** The window after adding a show in which its creator may delete it. The database holds the same number. */
export const SELF_DELETE_WINDOW_MINUTES = 60

/** What the show reads attach to a show the signed-in member added and may still delete (never present for anyone else). */
export interface ShowSelfDelete {
  /** When the window closes (database time). The control is only a hint: the server decides when the member presses it. */
  until: string
  /** Another member has added their own information, so the member is told why instead of being offered the deletion. */
  blocked: boolean
}

export type SelfDeleteRefusal = 'not_creator' | 'too_old' | 'others_have_data' | 'not_found'

/** Plain-language refusals. None says what another member added or who they are (expenses and tickets are private). */
export const SELF_DELETE_MESSAGES: Record<SelfDeleteRefusal, string> = {
  not_creator: 'Only administrators can delete shows',
  too_old: `You can delete a show you added for ${SELF_DELETE_WINDOW_MINUTES} minutes after adding it. That time has passed, so only an administrator can delete it now.`,
  others_have_data: 'Other members have added their own information to this show, so only an administrator can delete it.',
  not_found: 'Show not found',
}

export function isSelfDeleteRefusal(value: unknown): value is SelfDeleteRefusal {
  return typeof value === 'string' && Object.hasOwn(SELF_DELETE_MESSAGES, value)
}

/** Whether to offer the creator's Delete control for this show right now (a hint from the page's own data). */
export function offersSelfDelete(show: { selfDelete?: ShowSelfDelete | null }, now: number = Date.now()): boolean {
  const window = show.selfDelete
  if (!window) return false
  const until = Date.parse(window.until)
  return Number.isFinite(until) && now <= until
}
