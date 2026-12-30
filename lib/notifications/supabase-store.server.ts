import 'server-only'
import type { SupabaseClient } from '@supabase/supabase-js'
import { effectiveChoices, effectiveSettings } from '@/lib/notifications/preferences'
import { FESTIVAL_CANDIDATE_LIMIT, PRESALE_CANDIDATE_LIMIT, REMINDER_CANDIDATE_LIMIT } from '@/lib/notifications/store'
import type {
  BucketListCandidate, ClaimedDelivery, DeliveryOutcome, DueEvent, FestivalCandidate, MemberChoices, NewDelivery, NewNotification, NewShow, NotificationStore, PresaleCandidate, ReminderCandidate, ReviewCandidate, ReviewShowRow, ScheduledReminder, StoredNotification,
} from '@/lib/notifications/store'
import type { ShowSnapshot } from '@/lib/notifications/templates'
import type { VenuePlace } from '@/lib/place-label'

/*
 * The notification store over the service-role client. Used only by the scheduled job and the member's own test send, after
 * the route has verified CRON_SECRET or an active member session. Every method is one bounded query or one function from
 * the notification migration; none returns member content to a caller other than the engine that needs it.
 */

const IN_LIST = 100
/** One answer of the database API holds at most this many rows, however many a query or a function finds. */
const PAGE = 1000

class StoreError extends Error {
  constructor(operation: string, code: string | undefined) {
    super(`${operation}: ${code ?? 'database error'}`)
    this.name = 'NotificationStoreError'
  }
}

const chunks = <T>(items: readonly T[], size: number) => Array.from({ length: Math.ceil(items.length / size) }, (_, i) => items.slice(i * size, (i + 1) * size))

function check<T>(operation: string, result: { data: T; error: { code?: string } | null }): T {
  if (result.error) throw new StoreError(operation, result.error.code)
  return result.data
}

/** Reads page after page until one comes back short, or `most` rows were read. */
async function pages<T>(most: number, read: (from: number, to: number) => Promise<T[]>): Promise<T[]> {
  const rows: T[] = []
  while (rows.length < most) {
    const page = await read(rows.length, rows.length + PAGE - 1)
    rows.push(...page)
    if (page.length < PAGE) break
  }
  return rows
}

export function createSupabaseNotificationStore(db: SupabaseClient): NotificationStore {
  /**
   * The time zone and place of each show's venue, so a notification names the time on the venue's clock (DR-519) and the place as the
   * pages do (FT-0368). Unreadable, it leaves the times in Eastern and the city as typed, and never holds a notification back.
   */
  type Venue = VenuePlace & { time_zone: string | null }
  const venuesOf = async (showIds: readonly string[]): Promise<Map<string, Venue>> => {
    const venues = new Map<string, Venue>()
    for (const part of chunks([...new Set(showIds)], IN_LIST)) {
      const { data, error } = await db.from('shows').select('id, place:venues(time_zone, region, country)').in('id', part).overrideTypes<Array<{ id: string; place: Venue | null }>, { merge: false }>()
      if (error) { console.error('Venue places unavailable to notifications:', error.code ?? 'unknown'); return venues }
      for (const row of data ?? []) if (row.place) venues.set(row.id, row.place)
    }
    return venues
  }
  const ofVenue = (venue: Venue | undefined) => ({ venue_time_zone: venue?.time_zone ?? undefined, venue_place: venue ? { region: venue.region, country: venue.country } : undefined })
  const withVenues = async <T extends { show_id: string }>(rows: T[]): Promise<Array<T & ReturnType<typeof ofVenue>>> => {
    if (rows.length === 0) return []
    const venues = await venuesOf(rows.map((row) => row.show_id))
    return rows.map((row) => ({ ...row, ...ofVenue(venues.get(row.show_id)) }))
  }
  return {
    async members(userIds) {
      const ids = [...new Set(userIds)]
      const active: string[] = []
      for (const part of chunks(ids, 500)) {
        const found = check('active members', await db.rpc('notification_active_members', { p_ids: part })) as string[] | null
        active.push(...(found ?? []))
      }
      const result = new Map<string, MemberChoices>()
      for (const part of chunks(active, IN_LIST)) {
        const [preferences, settings] = await Promise.all([
          db.from('notification_preferences').select('user_id, category, in_app, push').in('user_id', part),
          db.from('notification_settings').select('user_id, quiet_enabled, quiet_start, quiet_end, timezone, reminder_lead, lock_screen_details, festival_lead_minutes').in('user_id', part),
        ])
        const preferenceRows = check('preferences', preferences) ?? []
        const settingsRows = check('settings', settings) ?? []
        for (const id of part) {
          result.set(id, {
            choices: effectiveChoices(preferenceRows.filter((row) => row.user_id === id)),
            settings: effectiveSettings(settingsRows.find((row) => row.user_id === id)),
          })
        }
      }
      return result
    },

    async insertNotifications(rows: readonly NewNotification[]) {
      if (!rows.length) return 0
      const data = check('insert notifications', await db.from('notifications')
        .upsert(rows as NewNotification[], { onConflict: 'user_id,dedup_key', ignoreDuplicates: true }).select('id'))
      return data?.length ?? 0
    },

    async withdrawScheduled(topic, kinds, now) {
      const data = check('withdraw reminders', await db.from('notifications')
        .update({ cancelled_at: now.toISOString() })
        .eq('topic', topic).in('kind', [...kinds]).gt('visible_at', now.toISOString()).is('cancelled_at', null).select('id'))
      return data?.length ?? 0
    },

    async scheduledReminders(kind, since) {
      return pages(FESTIVAL_CANDIDATE_LIMIT * 2, async (from, to) => (check('scheduled reminders', await db.from('notifications')
        .select('id, user_id, dedup_key, title, body, visible_at, planned_at, cancelled_at')
        .eq('kind', kind).or(`and(planned_at.is.null,cancelled_at.is.null),created_at.gte.${since.toISOString()}`)
        .order('id').range(from, to)) ?? []) as ScheduledReminder[])
    },

    async withdrawReminders(ids, now) {
      let count = 0
      for (const part of chunks(ids, IN_LIST)) {
        const data = check('withdraw reminders', await db.from('notifications')
          .update({ cancelled_at: now.toISOString() }).in('id', [...part]).is('planned_at', null).is('cancelled_at', null).select('id'))
        count += data?.length ?? 0
      }
      return count
    },

    async rescheduleReminder(id, { visible_at, title, body }) {
      const data = check('reschedule reminder', await db.from('notifications')
        .update({ visible_at, title, body, cancelled_at: null }).eq('id', id).is('planned_at', null).select('id'))
      return (data?.length ?? 0) > 0
    },

    async latestKey(topic, kind) {
      const data = check('latest notification', await db.from('notifications')
        .select('dedup_key').eq('topic', topic).eq('kind', kind).order('created_at', { ascending: false }).limit(1))
      return data?.[0]?.dedup_key ?? null
    },

    async unplanned(now, limit) {
      const data = check('unplanned notifications', await db.from('notifications')
        .select('id, user_id, category, kind, title, body, url, reason, topic, dedup_key, in_app, urgent, visible_at, read_at, dismissed_at')
        .is('planned_at', null).is('cancelled_at', null).lte('visible_at', now.toISOString()).order('visible_at').limit(limit))
      return (data ?? []) as StoredNotification[]
    },

    async devices(userIds) {
      const result = new Map<string, string[]>()
      for (const part of chunks([...new Set(userIds)], IN_LIST)) {
        const data = check('devices', await db.from('push_subscriptions').select('id, user_id').in('user_id', part)) ?? []
        for (const row of data) result.set(row.user_id, [...(result.get(row.user_id) ?? []), row.id])
      }
      return result
    },

    async planned(deliveries: readonly NewDelivery[], notificationIds, now) {
      for (const part of chunks(deliveries, 200)) {
        check('plan deliveries', await db.from('notification_deliveries')
          .upsert(part as NewDelivery[], { onConflict: 'notification_id,subscription_id', ignoreDuplicates: true }))
      }
      for (const part of chunks(notificationIds, IN_LIST)) {
        check('mark planned', await db.from('notifications').update({ planned_at: now.toISOString() }).in('id', [...part]).is('planned_at', null))
      }
      return deliveries.length
    },

    async ownDevices(userId) {
      return (check('own devices', await db.from('push_subscriptions').select('id, endpoint, p256dh, auth').eq('user_id', userId).limit(10)) ?? [])
    },

    async removeDevices(ids) {
      if (ids.length) check('remove devices', await db.from('push_subscriptions').delete().in('id', [...ids]))
    },

    async claimDeliveries(limit) {
      return (check('claim deliveries', await db.rpc('claim_notification_deliveries', { p_limit: limit, p_lease_seconds: 90 })) ?? []) as ClaimedDelivery[]
    },

    async completeDelivery(id, outcome: DeliveryOutcome, code, retryAfterSeconds) {
      check('complete delivery', await db.rpc('complete_notification_delivery', {
        p_id: id, p_outcome: outcome, p_error: code ?? null, p_retry_seconds: retryAfterSeconds ?? null,
      }))
    },

    async readEvents(limit) {
      return (check('read events', await db.rpc('read_due_notification_events', { p_limit: limit })) ?? []) as DueEvent[]
    },

    async completeEvents(ids) {
      for (const part of chunks(ids, 500)) check('complete events', await db.rpc('complete_notification_events', { p_ids: [...part] }))
    },

    async shows(ids) {
      const result = new Map<string, ShowSnapshot>()
      for (const part of chunks([...new Set(ids)], IN_LIST)) {
        const data = check('shows', await db.from('shows').select('id, title, date_time, venue, city, lifecycle_status, lifecycle_changed_at').in('id', part).is('recycled_at', null)) ?? []
        for (const row of data) result.set(row.id, { title: row.title, date_time: row.date_time, venue: row.venue, city: row.city, lifecycle_status: row.lifecycle_status, lifecycle_changed_at: row.lifecycle_changed_at })
      }
      for (const [id, venue] of await venuesOf(Array.from(result.keys()))) Object.assign(result.get(id)!, ofVenue(venue))
      return result
    },

    async showAudience(showId) {
      return (check('show audience', await db.rpc('notification_show_audience', { p_show: showId })) ?? []) as Array<{ user_id: string; status: 'going' | 'maybe' }>
    },

    async reminderCandidates(from, to) {
      const rows = await pages(REMINDER_CANDIDATE_LIMIT, async (first, last) => (check('reminder candidates',
        await db.rpc('notification_reminder_candidates', { p_from: from.toISOString(), p_to: to.toISOString() })
          .order('date_time').order('show_id').order('user_id').range(first, last)) ?? []) as Array<{
        show_id: string; title: string; date_time: string; venue: string; city: string; user_id: string; rsvp_updated_at: string | null
      }>)
      const venues = await venuesOf(rows.map((row) => row.show_id))
      return rows.map((row): ReminderCandidate => ({
        show: { id: row.show_id, title: row.title, date_time: row.date_time, venue: row.venue, city: row.city, ...ofVenue(venues.get(row.show_id)) },
        user_id: row.user_id, rsvp_updated_at: row.rsvp_updated_at,
      }))
    },

    async festivalCandidates(from, to) {
      return withVenues(await pages(FESTIVAL_CANDIDATE_LIMIT, async (first, last) => (check('festival candidates',
        await db.rpc('notification_festival_candidates', { p_from: from.toISOString(), p_to: to.toISOString() })
          .order('starts_at').order('user_id').order('item_id').range(first, last)) ?? []) as FestivalCandidate[]))
    },
    async presaleCandidates(from, to) {
      return pages(PRESALE_CANDIDATE_LIMIT, async (first, last) => (check('presale candidates',
        await db.rpc('notification_presale_candidates', { p_from: from.toISOString(), p_to: to.toISOString() })
          .order('starts_at').order('presale_id').order('user_id').range(first, last)) ?? []) as PresaleCandidate[])
    },
    async bucketListCandidates(now) {
      return withVenues((check('bucket list candidates', await db.rpc('notification_bucket_list_candidates', { p_now: now.toISOString() })) ?? []) as BucketListCandidate[])
    },
    async newShows(now) {
      return withVenues((check('new shows', await db.rpc('notification_new_shows', { p_now: now.toISOString() })) ?? []) as NewShow[])
    },

    async reviewCandidates(from, to) {
      return (check('review candidates', await db.rpc('notification_review_candidates', { p_from: from.toISOString(), p_to: to.toISOString() })) ?? []) as ReviewCandidate[]
    },

    async reviewShows(from, to) {
      type Row = Omit<ReviewShowRow, 'festival_id'> & { series_id: string | null }
      const window = (check('review shows', await db.rpc('notification_review_shows', { p_from: from.toISOString(), p_to: to.toISOString() })) ?? []) as Row[]
      // Which of the groups are festivals: the job reads only a group's id and type. Then every day of those festivals.
      const groups = [...new Set(window.flatMap((row) => row.series_id ?? []))]
      const labelled = (rows: Row[], festival: ReadonlySet<string>): ReviewShowRow[] => rows.map(({ series_id, ...row }) => ({ ...row, festival_id: series_id && festival.has(series_id) ? series_id : null }))
      if (groups.length === 0) return labelled(window, new Set())
      const types = check('review groups', await db.from('show_series').select('id, type').in('id', groups.slice(0, 50))) ?? []
      const festivals = types.filter((row) => row.type === 'festival').map((row) => row.id as string)
      const days = festivals.length
        ? ((check('review festival days', await db.rpc('notification_series_days', { p_series: festivals, p_from: from.toISOString(), p_to: to.toISOString() })) ?? []) as Row[])
        : []
      const festival = new Set(festivals)
      const merged = new Map<string, Row>()
      for (const row of [...window, ...days]) merged.set(row.show_id, row)
      return labelled([...merged.values()], festival)
    },

    async startRun(job, leaseSeconds) {
      return (check('start run', await db.rpc('start_job_run', { p_job: job, p_lease_seconds: leaseSeconds })) as string | null) ?? null
    },

    async finishRun(id, status, summary, errorCode) {
      check('finish run', await db.rpc('finish_job_run', { p_id: id, p_status: status, p_summary: summary, p_error: errorCode ?? null }))
    },

    async maintenance() {
      return (check('maintenance', await db.rpc('run_notification_maintenance')) ?? {}) as Record<string, number>
    },
  }
}
