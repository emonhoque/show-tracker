import { createHash, randomBytes } from 'node:crypto'

/**
 * The credential of a personal calendar subscription (FT-0053): 32 random bytes, 43 base64url characters. Only its
 * SHA-256 digest is stored (private.calendar_feed_credentials), so the database cannot reproduce a link. The gateway
 * (gateway/calendar-feed) carries the same pattern; tests/shows-and-attendance/calendar-feed.test.mjs keeps them equal.
 */
export const calendarTokenPattern = /^[A-Za-z0-9_-]{43}$/

export const newCalendarToken = () => randomBytes(32).toString('base64url')
export const calendarTokenHash = (token: string) => createHash('sha256').update(token).digest('hex')

/**
 * The credential from an `Authorization: Bearer <token>` header, or null for anything else. The route accepts it from
 * this header alone: a token in a path or query string would be written to request logs by the hosting platform.
 */
export function calendarBearerToken(header: string | null): string | null {
  const match = header?.match(/^Bearer ([A-Za-z0-9_-]{43})$/i)
  return match && calendarTokenPattern.test(match[1]) ? match[1] : null
}
