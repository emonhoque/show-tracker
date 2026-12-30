import { z } from 'zod'
import {
  DEFAULT_FESTIVAL_LEAD, NOTIFICATION_CATEGORIES, MEMBER_CATEGORIES, categoryDefinition, isCenterOnly, isNotificationCategory, isReminderLead,
  type NotificationCategory, type ReminderLead,
} from '@/lib/notifications/categories'
import { DEFAULT_TIME_ZONE, clockMinutes, isValidTimeZone, type QuietHours } from '@/lib/notifications/timing'

/*
 * What a member chose, and what applies when they chose nothing. The database holds only explicit choices; this module
 * merges them with the registry defaults, so the engine, the API and the settings page all read one answer.
 */

export interface ChannelChoice { inApp: boolean; push: boolean }

export interface NotificationSettings extends QuietHours {
  reminderLead: ReminderLead
  /** Whether a push may name the show on the lock screen. Off: "Show Tracker" and a generic line, nothing else. */
  lockScreenDetails: boolean
  /** Minutes before a planned set on another stage that the stage-change reminder arrives (Festival Mode, FT-0174). */
  festivalLeadMinutes: number
}

const isFestivalLead = (value: unknown): value is number => typeof value === 'number' && Number.isInteger(value) && value >= 5 && value <= 60

export const DEFAULT_SETTINGS: NotificationSettings = {
  enabled: true, start: '22:00', end: '08:00', timezone: DEFAULT_TIME_ZONE, reminderLead: 'morning_of', lockScreenDetails: true, festivalLeadMinutes: DEFAULT_FESTIVAL_LEAD,
}

interface PreferenceRow { category: string; in_app: boolean; push: boolean }
interface SettingsRow {
  quiet_enabled: boolean; quiet_start: string; quiet_end: string; timezone: string; reminder_lead: string; lock_screen_details: boolean; festival_lead_minutes?: number
}

/** The member's effective choice per category: their row, else the registry default. Unknown categories in rows are ignored. */
export function effectiveChoices(rows: readonly PreferenceRow[] | null | undefined): Record<NotificationCategory, ChannelChoice> {
  const explicit = new Map((rows ?? []).filter((row) => isNotificationCategory(row.category)).map((row) => [row.category, row]))
  return Object.fromEntries(NOTIFICATION_CATEGORIES.map((category) => {
    const row = explicit.get(category.id)
    return [category.id, row ? { inApp: row.in_app, push: row.push && !isCenterOnly(category.id) } : { ...category.defaults }]
  })) as Record<NotificationCategory, ChannelChoice>
}

/** Settings from a row (or the defaults); a malformed stored value falls back to the default instead of failing delivery. */
export function effectiveSettings(row: SettingsRow | null | undefined): NotificationSettings {
  if (!row) return { ...DEFAULT_SETTINGS }
  const clock = (value: string, fallback: string) => (clockMinutes(value) === null ? fallback : value.slice(0, 5))
  return {
    enabled: row.quiet_enabled !== false,
    start: clock(row.quiet_start, DEFAULT_SETTINGS.start),
    end: clock(row.quiet_end, DEFAULT_SETTINGS.end),
    timezone: isValidTimeZone(row.timezone) ? row.timezone : DEFAULT_SETTINGS.timezone,
    reminderLead: isReminderLead(row.reminder_lead) ? row.reminder_lead : DEFAULT_SETTINGS.reminderLead,
    lockScreenDetails: row.lock_screen_details !== false,
    festivalLeadMinutes: isFestivalLead(row.festival_lead_minutes) ? row.festival_lead_minutes : DEFAULT_FESTIVAL_LEAD,
  }
}

const clockText = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use a time like 22:00.')

/** The settings page's save request. Strict: an unknown key is a client bug, not something to ignore. */
export const saveSchema = z.strictObject({
  categories: z.array(z.strictObject({
    id: z.string().refine((id) => isNotificationCategory(id) && MEMBER_CATEGORIES.some((category) => category.id === id), 'Unknown category.'),
    inApp: z.boolean(),
    push: z.boolean(),
  }).refine(({ id, push }) => !push || !isCenterOnly(id), 'This category is never pushed.')).max(NOTIFICATION_CATEGORIES.length).optional(),
  settings: z.strictObject({
    quietEnabled: z.boolean(),
    quietStart: clockText,
    quietEnd: clockText,
    timezone: z.string().max(64).refine(isValidTimeZone, 'Unknown time zone.'),
    reminderLead: z.string().refine(isReminderLead, 'Unknown reminder timing.'),
    lockScreenDetails: z.boolean(),
    festivalLeadMinutes: z.number().int().min(5).max(60).optional(),
  }).refine((settings) => settings.quietStart !== settings.quietEnd, { message: 'Quiet hours need different start and end times.' }).optional(),
})
export type SaveRequest = z.infer<typeof saveSchema>

/** Whether any channel of the category is on: a category with both off produces nothing at all. */
export const categoryWanted = (choice: ChannelChoice) => choice.inApp || choice.push

export { categoryDefinition }
