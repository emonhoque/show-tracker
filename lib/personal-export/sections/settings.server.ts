import 'server-only'
import { KIND_LABELS, topicLabel, valueText, type OwnCorrection } from '@/lib/corrections'
import { featureChoices, featureVisible, offeredFeatures } from '@/lib/features'
import { readMyFeatures } from '@/lib/feature-access.server'
import { LINK_SERVICES, linkServices } from '@/lib/link-services'
import { NOTIFICATION_CATEGORIES, REMINDER_LEADS } from '@/lib/notifications/categories'
import { effectiveChoices, effectiveSettings } from '@/lib/notifications/preferences'
import { readOwn, type ReadSection } from '@/lib/personal-export/own.server'
import { adminAccessOf, permissionLabel } from '@/lib/permissions'

const STATES = { open: 'Open', done: 'Done', declined: 'Declined', withdrawn: 'Taken back' }

/** Choices, never devices, addresses or codes: push devices and the calendar address are not read at all. */
export const readSettingsSection: ReadSection = async (own) => {
  const [preferences, choices, settings, guides, access, asked, admin] = await Promise.all([
    readOwn<{ user_id: string; show_expenses_by_default: boolean; share_attendance_names: boolean; export_brand_name: boolean; feature_visibility: unknown; music_service: string | null; maps_service: string | null }>(own, 'member_preferences', 'user_id, show_expenses_by_default, share_attendance_names, export_brand_name, feature_visibility, music_service, maps_service', ['user_id']),
    readOwn<{ category: string; in_app: boolean; push: boolean }>(own, 'notification_preferences', 'category, in_app, push', ['category']),
    readOwn<Parameters<typeof effectiveSettings>[0] & { user_id: string }>(own, 'notification_settings', 'user_id, quiet_enabled, quiet_start, quiet_end, timezone, reminder_lead, lock_screen_details, festival_lead_minutes', ['user_id']),
    readOwn<{ guide_key: string; explored_at: string }>(own, 'explore_progress', 'guide_key, explored_at', ['guide_key']),
    readMyFeatures(own.db),
    // Both answer for the signed-in member alone. A file without them would look complete, so a failure is one of the whole export.
    own.db.rpc('my_corrections'),
    own.db.rpc('my_admin_access'),
  ])
  if (asked.error || admin.error) throw new Error(`Could not read ${asked.error ? 'corrections' : 'permissions'}: ${(asked.error ?? admin.error)!.code}`)
  const corrections = (asked.data ?? []) as OwnCorrection[]
  const administration = adminAccessOf(admin.data)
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
        rows: offeredFeatures({ journal: access.journal !== 'off', studio: access.studio !== 'off' }).map(({ id, label }) => ({ feature: label, shown: featureVisible(features, id) })),
      },
      {
        key: 'guides', title: 'Guides you explored', columns: [{ key: 'guide', label: 'Guide' }, { key: 'explored_at', label: 'Explored', kind: 'moment' }],
        rows: guides.map((row) => ({ guide: row.guide_key, explored_at: row.explored_at })),
      },
      {
        // The database answers with the newest 200.
        key: 'corrections', title: corrections.length === 200 ? 'Corrections you sent, the newest 200' : 'Corrections you sent',
        columns: [{ key: 'sent_at', label: 'Sent', kind: 'moment' }, { key: 'record', label: 'About' }, { key: 'kind', label: 'Kind' }, { key: 'what', label: 'What is wrong' }, { key: 'proposed', label: 'You proposed' },
          { key: 'note', label: 'Your note' }, { key: 'source', label: 'Source', kind: 'link' }, { key: 'state', label: 'State' }, { key: 'answered_at', label: 'Answered', kind: 'moment' }, { key: 'reason', label: 'Reason' }],
        rows: corrections.map((row) => ({ sent_at: row.created_at, record: row.record_label, kind: KIND_LABELS[row.kind].one, what: topicLabel(row.kind, row.topic), proposed: row.other?.label ?? valueText(row.proposed),
          note: row.note, source: row.source_url, state: STATES[row.state], answered_at: row.answered_at, reason: row.reason })),
      },
      {
        key: 'administration', title: 'What you may administer', columns: [{ key: 'may', label: 'You may' }],
        rows: administration.administrator ? [{ may: 'Everything (full administrator)' }] : administration.permissions.map((permission) => ({ may: permissionLabel(permission) })),
      },
    ],
  }
}
