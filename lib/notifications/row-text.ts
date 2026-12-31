import type { FeedItem } from '@/lib/notifications/feed'

/*
 * What a Notification Center row says besides its title and message (V2.2 WS-B, FT-0344, owner direction): nothing that the row
 * already says. Every notification still stores why the member received it (the engine requires it, and push and the database keep
 * it), but "You are going to this show." under a show's own change, or "You earned this achievement." under an achievement, repeats
 * the title, the message and the category icon. A reason is shown only when it tells the member something the notification does
 * not: today that is a show change for a show the member only answered Maybe to. A reason this list does not know is shown, never
 * hidden, so a new producer's context is not lost by accident (tests/notifications/row-text.test.mjs checks every template).
 */

/** The reasons the producers write that only restate the notification (lib/notifications/templates.ts). */
const RESTATES = new Set([
  'You are going to this show.',
  'You are going to this show and asked for a reminder.',
  'You were going to this show.',
  'You were going to these festival days.',
  'You earned this achievement.',
  'You are going and have no ticket yet.',
  'You sent yourself a test.',
  'New shows are announced to every member.',
  'You reported a correction.',
  'You suggested a correction.',
])

/** The reason to show under a row, or null when it adds nothing. */
export function contextLine(item: Pick<FeedItem, 'reason'>): string | null {
  const reason = item.reason.trim()
  return reason && !RESTATES.has(reason) ? reason : null
}

/** A filler message ("Open the show for details.") says only what the whole row being a link already says. */
const FILLER = new Set(['Open the show for details.'])

/** The message to show under a row's title, or null when it is empty or only filler. */
export function messageLine(item: Pick<FeedItem, 'body'>): string | null {
  const body = item.body?.trim()
  return body && !FILLER.has(body) ? body : null
}
