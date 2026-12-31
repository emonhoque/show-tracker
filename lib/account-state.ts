/*
 * A member whose account is not open: suspended by an administrator, or planned to be deleted ("leaving"). Neither is signed out, so neither is told to
 * sign in again: the server answers 403 with a header of its own, and every page then goes to the one page for that state (DEC-1073).
 *   suspended  Supabase Auth refuses everything and says why: `user_banned`. Their sessions have ended, so this is met mostly after a sign-in.
 *   leaving    Auth lets them in, and the account carries a mark that only the database writes. The database answers them nothing but their own state.
 * Safe for the browser: nothing here decides who is in which state.
 */
export type HeldState = 'suspended' | 'leaving'

export const HELD_PATHS: Record<HeldState, string> = { suspended: '/auth/suspended', leaving: '/auth/leaving' }
export const HELD_HEADER = 'x-show-tracker-account'
export const HELD_TEXTS: Record<HeldState, string> = { suspended: 'Your account is suspended.', leaving: 'Your account is scheduled to be deleted.' }

/** Whether Auth refused because the account is suspended. */
export const isSuspension = (error: unknown): boolean => (error as { code?: string } | null)?.code === 'user_banned'

/** Whether a verified user, or the verified claims of a token, belong to an account that is planned to be deleted. */
export const isLeaving = (of: { app_metadata?: object } | null | undefined): boolean => (of?.app_metadata as { account?: unknown } | undefined)?.account === 'leaving'

/** The page for the state a server answer names, or null. */
export const heldPath = (state: string | null): string | null => (state === 'suspended' || state === 'leaving' ? HELD_PATHS[state] : null)
