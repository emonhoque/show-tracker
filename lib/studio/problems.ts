import type { StudioProblem } from './client'

// What the member reads when something in Studio did not work.

const OPENING: Partial<Record<StudioProblem, string>> = {
  offline: 'Studio needs a connection to open.',
  signed_out: 'You are signed out. Sign in again to open Studio.',
  off: 'This feature is currently unavailable. Your creations are saved.',
}
export const openingProblem = (why: StudioProblem) => OPENING[why] ?? 'Studio could not be loaded. Try again.'

const REFUSED: Partial<Record<StudioProblem, string>> = {
  signed_out: 'Not saved: you are signed out. Sign in again in another tab, then try again here.',
  off: 'Not saved: this feature is currently unavailable. You can still save the image.',
  demo: 'Nothing is kept in the demo. You can save the image.',
  full: 'Not saved: you have as many of these as can be kept. Delete one, then try again.',
  not_attended: 'Not saved: a stub is for a show you went to.',
  exists: 'Not saved: this show already has a stub.',
  not_found: 'Not saved: this was deleted on another device.',
}
export const savingProblem = (why: StudioProblem) => REFUSED[why] ?? 'This could not be saved. You can still save the image.'
