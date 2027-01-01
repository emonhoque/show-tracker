/*
 * What time it is for the server, in a browser whose own clock may be wrong. Every answer says when it was given (its `Date` header), so the
 * difference is known after the first one. Used where the server decides by its own clock what the page shows: until when a show is going on.
 * On the server itself nothing is ever noted, so there it is simply the time.
 */

/** The header counts whole seconds and the answer took a moment: a smaller difference says nothing about the device's clock. */
const TOLERANCE_MS = 5_000

let ahead = 0

/** Takes the time of an answer that has just arrived from the server itself. Never one that was kept: its time is of the past. */
export function noteServerTime(response: Pick<Response, 'headers'>): void {
  const said = Date.parse(response.headers.get('date') ?? '')
  if (!Number.isFinite(said)) return
  const difference = said - Date.now()
  ahead = Math.abs(difference) > TOLERANCE_MS ? difference : 0
}

/** The server's time in milliseconds, as far as it is known. */
export const serverNow = (): number => Date.now() + ahead
