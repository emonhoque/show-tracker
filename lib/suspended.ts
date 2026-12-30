/*
 * What a suspended member is told (DEC-1073). Supabase Auth refuses everything for a suspended account, also in a session that is still open,
 * and says why: `user_banned`. Without this the application took it for "signed out". The server answers 403 with a header of its own, and every
 * page then goes to one page that says so. Safe for the browser: nothing here decides who is suspended.
 */
export const SUSPENDED_PATH = '/auth/suspended'
export const SUSPENDED_HEADER = 'x-show-tracker-suspended'
export const SUSPENDED_TEXT = 'Your account is suspended. Contact an administrator.'

/** Whether Auth refused because the account is suspended. */
export const isSuspension = (error: unknown): boolean => (error as { code?: string } | null)?.code === 'user_banned'
