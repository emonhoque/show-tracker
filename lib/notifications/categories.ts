/*
 * The notification category registry (FT-0226, FT-0227). One place says which categories exist, what a member sees for
 * each, and the default of each channel. The database stores only a member's explicit choice (notification_preferences),
 * so a default can change here without a migration, and a category nobody produces yet costs nothing.
 *
 * Governing principle (owner, NOTIFICATIONS.md §1): Show Tracker is a utility, not an engagement platform. A category is
 * pushed by default only when it is about a show the member said they are going to and the member can act on it.
 * Routine information stays in the Notification Center. In-app and push are independent switches.
 *
 * `status` is 'active' when a producer in this repository creates the category's notifications today, and 'reserved'
 * when the category and its contract exist for a feature that is not built yet (lib/notifications/README.md, "Consumers
 * to come"). Reserved categories are valid for a producer to use but are not listed to members: there is nothing yet to
 * control.
 */

export const NOTIFICATION_CATEGORIES = [
  {
    id: 'show_changes',
    label: 'Show changes',
    description: 'A show you are going to, or might go to, changes day, time or venue.',
    defaults: { inApp: true, push: true },
    status: 'active',
  },
  {
    id: 'show_reminders',
    label: 'Show reminders',
    description: 'A reminder before a show you are going to.',
    defaults: { inApp: true, push: true },
    status: 'active',
  },
  {
    id: 'presales',
    label: 'Presales',
    description: 'A presale starts in 15 minutes, for a show you answered Going or Maybe and have no ticket for yet.',
    defaults: { inApp: true, push: false },
    status: 'active',
  },
  {
    id: 'achievements',
    label: 'Achievements',
    description: 'A badge you unlock, kept as a record.',
    defaults: { inApp: true, push: false },
    status: 'active',
  },
  {
    id: 'attendance_review',
    label: 'After the show',
    description: 'A prompt the morning after a show, to say which sets you saw.',
    defaults: { inApp: true, push: false },
    status: 'active',
  },
  {
    id: 'festival_schedule',
    label: 'Festival sets',
    description: 'A set you planned at a festival is on another stage than the one before it, so it is time to head over.',
    defaults: { inApp: true, push: true },
    status: 'active',
  },
  {
    id: 'bucket_list',
    label: 'Bucket list',
    description: 'An artist on your bucket list is added to an upcoming show.',
    defaults: { inApp: true, push: false },
    status: 'active',
  },
  {
    id: 'new_shows',
    label: 'New shows',
    description: 'Somebody adds a show. Several added together arrive as one notification.',
    defaults: { inApp: true, push: false },
    status: 'active',
  },
  {
    id: 'corrections',
    label: 'Corrections',
    description: 'A correction you suggested is reviewed. In the app only.',
    defaults: { inApp: true, push: false },
    status: 'active',
    centerOnly: true,
  },
] as const

export type NotificationCategory = (typeof NOTIFICATION_CATEGORIES)[number]['id']

/** `system` notifications (the member's own test) are not a category members control: they only ever go to the member who asked. */
export const SYSTEM_CATEGORY = 'system'

export const CATEGORY_IDS: readonly NotificationCategory[] = NOTIFICATION_CATEGORIES.map((category) => category.id)

export function isNotificationCategory(value: unknown): value is NotificationCategory {
  return typeof value === 'string' && (CATEGORY_IDS as readonly string[]).includes(value)
}

export function categoryDefinition(id: NotificationCategory) {
  return NOTIFICATION_CATEGORIES.find((category) => category.id === id)!
}

/** A category that is never pushed: it has no push switch, and a stored choice for push means nothing. */
export const isCenterOnly = (id: string): boolean => NOTIFICATION_CATEGORIES.some((category) => category.id === id && 'centerOnly' in category)

/** The categories a member can control today. */
export const MEMBER_CATEGORIES = NOTIFICATION_CATEGORIES.filter((category) => category.status === 'active')

/** Minutes before a planned set on another stage that the stage-change reminder arrives (Festival Mode, FT-0174). */
export const FESTIVAL_LEAD_CHOICES = [5, 10, 15, 20, 30, 45, 60] as const
export const DEFAULT_FESTIVAL_LEAD = 15

/** When a show reminder arrives (notification_settings.reminder_lead). */
export const REMINDER_LEADS = [
  { id: 'evening_before', label: 'Evening before', summary: '6:00 PM' },
  { id: 'morning_of', label: 'Morning of the show', summary: '9:00 AM' },
  { id: 'off', label: 'No reminders', summary: 'Never' },
] as const
export type ReminderLead = (typeof REMINDER_LEADS)[number]['id']

export function isReminderLead(value: unknown): value is ReminderLead {
  return REMINDER_LEADS.some((lead) => lead.id === value)
}
