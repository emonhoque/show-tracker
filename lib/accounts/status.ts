import { SHOW_TIME_ZONE } from '@/lib/show-calendar'

// What the database says about an account that is suspended or scheduled to be deleted (private.account_status, MIG-173). For the pages of those two
// states and the actions behind them; safe for the browser.

export type Appeal = { state: 'open' | 'resolved' | 'declined'; message: string; sent_at: string; answer: string | null; answered_at: string | null }
export type AccountStatus = { suspended: boolean; deletion: { due_at: string; by_member: boolean; waits: boolean } | null; appeal: Appeal | null; can_appeal: boolean; journal_photos: boolean }

export const APPEAL_MAX = 1000
export const FEEDBACK_MAX = 300
/** The codes of these emails work this long (private.issue_code). */
export const ACCOUNT_CODE_LIFE_MS = 10 * 60 * 1000

const day = new Intl.DateTimeFormat('en-US', { timeZone: SHOW_TIME_ZONE, weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' })

/** "Wednesday, January 13, 2027": the day an account is deleted, on the app's own clock, so that every email and page names the same one. */
export const deletionDay = (due: string | Date): string => day.format(new Date(due))

const shortDay = new Intl.DateTimeFormat('en-US', { timeZone: SHOW_TIME_ZONE, month: 'long', day: 'numeric' })

/** "December 30": when an appeal was sent. */
export const appealDay = (sent: string): string => shortDay.format(new Date(sent))

const monthYear = new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', month: 'long', year: 'numeric' })

/** "December 2026", of a date that stands for a whole month. */
export const monthName = (month: string): string => monthYear.format(new Date(month))

/** What becomes of an appeal, as the member reads it. */
export const APPEAL_STATES = { open: 'Waiting for an answer', resolved: 'Resolved', declined: 'Declined' } as const
