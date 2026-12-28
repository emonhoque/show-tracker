import type { ErrorCode } from './client'

// What the member reads when something in the Journal did not work. A sentence about a save always says that nothing is lost, because it is true:
// everything stays on the device until the server has confirmed the card (save.ts).

const KEPT = 'Everything is kept on this device.'
const SAVING: Partial<Record<ErrorCode, string>> = {
  offline: `Not saved yet. ${KEPT} Tap Done again when you have a connection.`,
  signed_out: `Not saved: you are signed out. ${KEPT} Sign in again to finish it.`,
  off: `Not saved: the Journal is turned off at the moment. ${KEPT}`,
  demo: 'Cards are not kept in the demo. You can save this one as an image.',
  member_full: `Not saved: your Journal is full. ${KEPT} Words and layout can still be saved. Remove a photo to add another.`,
  store_full: `Not saved: no new photos can be added at the moment. ${KEPT} Words and layout can still be saved.`,
  too_large: `Not saved: a photo on this card is too large. ${KEPT} Take it off the card and try again.`,
  not_a_jpeg: `Not saved: a photo on this card could not be read. ${KEPT} Take it off the card and try again.`,
  too_many_waiting: `Not saved: too many photos of unfinished cards are waiting. ${KEPT} Try again tomorrow, or finish the other cards first.`,
  not_attended: `Not saved: a card is for a show you went to. ${KEPT}`,
  invalid: `Not saved: something on this card could not be read. ${KEPT}`,
}
export const savingProblem = (code: ErrorCode): string => SAVING[code] ?? `Not saved yet. ${KEPT} Try Done again.`

const OPENING: Partial<Record<ErrorCode, string>> = {
  offline: 'The Journal needs a connection to open. Unfinished cards are kept on this device.',
  signed_out: 'You are signed out. Sign in again to open your Journal.',
  off: 'The Journal is turned off at the moment. Your cards are kept.',
  not_found: 'This card does not exist.',
}
export const openingProblem = (code: ErrorCode): string => OPENING[code] ?? 'Your Journal could not be loaded. Try again.'
