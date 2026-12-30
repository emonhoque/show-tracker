import 'server-only'
import { featureChoices, featureVisible, offeredFeatures } from '@/lib/features'
import { readJournalAccess } from '@/lib/journal/server/access.server'
import { LINK_SERVICES, linkServices } from '@/lib/link-services'
import { NOTIFICATION_CATEGORIES, REMINDER_LEADS } from '@/lib/notifications/categories'
import { effectiveChoices, effectiveSettings } from '@/lib/notifications/preferences'
import { readOwn, type ReadSection } from '@/lib/personal-export/own.server'
import { readStudioAccess } from '@/lib/studio/server/access.server'

/** Choices, never devices, addresses or codes: push devices and the calendar address are not read at all. */
export const readSettingsSection: ReadSection = async (own) => {
  const [preferences, choices, settings, guides, journal, studio] = await Promise.all([
    readOwn<{ user_id: string; show_expenses_by_default: boolean; share_attendance_names: boolean; export_brand_name: boolean; feature_visibility: unknown; music_service: string | null; maps_service: string | null }>(own, 'member_preferences', 'user_id, show_expenses_by_default, share_attendance_names, export_brand_name, feature_visibility, music_service, maps_service', ['user_id']),
    readOwn<{ category: string; in_app: boolean; push: boolean }>(own, 'notification_preferences', 'category, in_app, push', ['category']),
    readOwn<Parameters<typeof effectiveSettings>[0] & { user_id: string }>(own, 'notification_settings', 'user_id, quiet_enabled, quiet_start, quiet_end, timezone, reminder_lead, lock_screen_details, festival_lead_minutes', ['user_id']),
    readOwn<{ guide_key: string; explored_at: string }>(own, 'explore_progress', 'guide_key, explored_at', ['guide_key']),
    readJournalAccess(own.db),
    readStudioAccess(own.db),
  ])
  const { show_expenses_by_default = false, share_attendance_names = true, export_brand_name = true } = preferences[0] ?? {}
  // Hiding a feature hides it on the pages only: what it holds is in the file all the same.
  const features = featureChoices(preferences[0]?.feature_visibility)
  const links = linkServices(preferences[0])
  const quiet = effectiveSettings(settings[0])
  const chosen = effectiveChoices(choices)
  return {
    title: 'Settings',
    tables: [
      {
        key: 'settings', title: 'Settings', single: true,
        columns: [{ key: 'spending_shown', label: 'Spending shown at first' }, { key: 'name_shared', label: 'Name shown to others at shows' }, { key: 'brand_on_images', label: 'Show Tracker name on images' },
          { key: 'quiet_hours', label: 'Quiet hours' }, { key: 'time_zone', label: 'Time zone' }, { key: 'reminder', label: 'Show reminder' }, { key: 'festival_minutes', label: 'Minutes before a festival set' }, { key: 'lock_screen', label: 'Details on the lock screen' }, { key: 'music_first', label: 'Music links open first in' }, { key: 'maps_first', label: 'Directions open first in' }],
        rows: [{ spending_shown: show_expenses_by_default, name_shared: share_attendance_names, brand_on_images: export_brand_name, quiet_hours: quiet.enabled ? `${quiet.start} to ${quiet.end}` : 'Off', time_zone: quiet.timezone,
          reminder: REMINDER_LEADS.find((lead) => lead.id === quiet.reminderLead)?.label ?? quiet.reminderLead, festival_minutes: quiet.festivalLeadMinutes, lock_screen: quiet.lockScreenDetails,
          music_first: LINK_SERVICES.music.find(({ id }) => id === links.music)!.label, maps_first: LINK_SERVICES.maps.find(({ id }) => id === links.maps)!.label }],
      },
      {
        key: 'notifications', title: 'Notifications', columns: [{ key: 'about', label: 'About' }, { key: 'in_app', label: 'In the app' }, { key: 'push', label: 'On your devices' }],
        rows: NOTIFICATION_CATEGORIES.map(({ id, label }) => ({ about: label, in_app: chosen[id].inApp, push: chosen[id].push })),
      },
      {
        key: 'features', title: 'Features', columns: [{ key: 'feature', label: 'Feature' }, { key: 'shown', label: 'Shown' }],
        rows: offeredFeatures({ journal: journal !== 'off', studio: studio !== 'off' }).map(({ id, label }) => ({ feature: label, shown: featureVisible(features, id) })),
      },
      {
        key: 'guides', title: 'Guides you explored', columns: [{ key: 'guide', label: 'Guide' }, { key: 'explored_at', label: 'Explored', kind: 'moment' }],
        rows: guides.map((row) => ({ guide: row.guide_key, explored_at: row.explored_at })),
      },
    ],
  }
}
