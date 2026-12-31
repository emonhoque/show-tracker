import type { ChannelChoice, NotificationSettings } from '@/lib/notifications/preferences'
import type { NotificationCategory } from '@/lib/notifications/categories'
import type { ShowSnapshot } from '@/lib/notifications/templates'
import type { VenuePlace } from '@/lib/place-label'
import type { PresaleType } from '@/lib/presales'

/*
 * What the engine needs from storage, and nothing else. The engine, the consumers and the job are written against this
 * interface; `supabase-store.server.ts` implements it over the service-role client and the tests implement it in memory.
 * Every method is one bounded query or one database function, so a run's cost is easy to see.
 */

export interface MemberChoices {
  choices: Record<NotificationCategory, ChannelChoice>
  settings: NotificationSettings
}

/** A row to create. `dedupKey` is unique per member: an existing one makes the insert a no-op. */
export interface NewNotification {
  user_id: string
  category: string
  kind: string
  title: string
  body: string | null
  url: string
  reason: string
  topic: string | null
  dedup_key: string
  in_app: boolean
  urgent: boolean
  visible_at: string
  /** Set only for a notification whose push the producer of the row delivers itself (the member's own test). */
  planned_at?: string | null
}

export interface StoredNotification extends NewNotification {
  id: string
  read_at: string | null
  dismissed_at: string | null
}

export interface NewDelivery {
  notification_id: string
  user_id: string
  subscription_id: string
  scheduled_for: string
}

export interface ClaimedDelivery {
  delivery_id: string
  attempts: number
  user_id: string
  notification: { id: string; category: string; kind: string; title: string; body: string | null; url: string; dedup_key: string; urgent: boolean }
  subscription: { id: string; endpoint: string; p256dh: string; auth: string }
  lock_screen_details: boolean
}

export type DeliveryOutcome = 'sent' | 'retry' | 'gone' | 'failed'

export interface DueEvent {
  id: number
  kind: string
  subject_id: string | null
  actor_id: string | null
  payload: Record<string, unknown>
  created_at: string
}

export interface ReminderCandidate {
  show: ShowSnapshot & { id: string }
  user_id: string
  rsvp_updated_at: string | null
}

/** A show a member was Going to, still without an answer to its post-show review (FT-0074). */
export interface ReviewCandidate {
  show_id: string
  user_id: string
}

/** A show behind a review candidate, or another day of its festival: when it started, its timetable, and its festival. */
export interface ReviewShowRow {
  show_id: string
  title: string
  date_time: string
  venue: string
  city: string
  festival_id: string | null
  schedule: Array<{ kind: string; starts_at: string | null; ends_at: string | null }>
}

/** An upcoming show whose lineup holds an artist the member listed with alerts on (WS-G, FT-0140). */
export interface BucketListCandidate {
  user_id: string
  artist_id: string
  artist_name: string
  show_id: string
  title: string
  venue: string
  city: string
  venue_time_zone?: string | null
  venue_place?: VenuePlace | null
  starts_at: string
}

/** A show announced to the members as new (FT-0403): one row per show, with everyone to tell. */
export interface NewShow {
  /** When it was announced: the same for all shows announced together. */
  batch: string
  show_id: string
  title: string
  venue: string
  city: string
  venue_time_zone?: string | null
  venue_place?: VenuePlace | null
  starts_at: string
  user_ids: string[]
}

/** A planned set on another stage than the member's previous planned set (FT-0174): the reminder is about getting there. */
export interface FestivalCandidate {
  user_id: string
  item_id: string
  show_id: string
  label: string
  stage: string
  starts_at: string
  prev_stage: string
  prev_label: string | null
  venue_time_zone?: string | null
}

/** A member to remind of a presale that is about to start (FT-0314). The shareable code is not part of it: it stays on the show's page. */
export interface PresaleCandidate {
  presale_id: string
  show_id: string
  title: string
  presale_type: PresaleType
  provider: string
  starts_at: string
  time_zone: string
  user_id: string
  answer: 'going' | 'maybe'
}

/** The most rows `notification_presale_candidates` answers. */
export const PRESALE_CANDIDATE_LIMIT = 5000

/** The most rows `notification_festival_candidates` answers: a full answer may be missing some, so its silence proves nothing. */
export const FESTIVAL_CANDIDATE_LIMIT = 5000

/** The most show reminder candidates one run reads: with as many as this some may be missing, so their silence proves nothing. */
export const REMINDER_CANDIDATE_LIMIT = 5000

/** A reminder that was created for a time still to come, as the consumer that keeps it true reads it back. */
export interface ScheduledReminder {
  id: string
  user_id: string
  dedup_key: string
  title: string
  body: string | null
  visible_at: string
  /** Set once its push was decided: from then on it is history and never changes. */
  planned_at: string | null
  cancelled_at: string | null
}

export interface NotificationStore {
  /** Choices and settings of each member (defaults filled in). Members not active are absent. */
  members(userIds: readonly string[]): Promise<Map<string, MemberChoices>>
  /** Creates the rows; a (member, dedup key) that exists is skipped. Returns how many were created. */
  insertNotifications(rows: readonly NewNotification[]): Promise<number>
  /** Withdraws not-yet-visible notifications of a topic and kinds. Returns how many. */
  withdrawScheduled(topic: string, kinds: readonly string[], now: Date): Promise<number>
  /** The reminders of a kind that are still to be delivered, whatever their age, plus every one created since `since`. */
  scheduledReminders(kind: string, since: Date): Promise<ScheduledReminder[]>
  /** Withdraws reminders that were not delivered yet, visible or not. Returns how many. */
  withdrawReminders(ids: readonly string[], now: Date): Promise<number>
  /** Gives a reminder that was not delivered yet its new time and text; a withdrawn one stands again. False when it was delivered. */
  rescheduleReminder(id: string, to: { visible_at: string; title: string; body: string | null }): Promise<boolean>
  /** The dedup key of the newest notification of a kind about a topic, whoever it went to. Null when there is none. */
  latestKey(topic: string, kind: string): Promise<string | null>
  /** Visible, uncancelled notifications whose push has not been planned yet. */
  unplanned(now: Date, limit: number): Promise<StoredNotification[]>
  /** The registered push devices (ids) of each member. */
  devices(userIds: readonly string[]): Promise<Map<string, string[]>>
  /** Records the planned deliveries and marks the notifications planned, in that order. */
  planned(deliveries: readonly NewDelivery[], notificationIds: readonly string[], now: Date): Promise<number>
  /** One member's own devices with their keys, for the test notification the member sent themselves. */
  ownDevices(userId: string): Promise<Array<{ id: string; endpoint: string; p256dh: string; auth: string }>>
  removeDevices(ids: readonly string[]): Promise<void>
  claimDeliveries(limit: number): Promise<ClaimedDelivery[]>
  completeDelivery(id: string, outcome: DeliveryOutcome, code?: string, retryAfterSeconds?: number): Promise<void>
  readEvents(limit: number): Promise<DueEvent[]>
  completeEvents(ids: readonly number[]): Promise<void>
  /** The current start, venue and city of shows, by id. A deleted show is absent. */
  shows(ids: readonly string[]): Promise<Map<string, ShowSnapshot>>
  /** Active members who answered Going or Maybe. */
  showAudience(showId: string): Promise<Array<{ user_id: string; status: 'going' | 'maybe' }>>
  reminderCandidates(from: Date, to: Date): Promise<ReminderCandidate[]>
  /** Active members Going to a show that started in the window, with no answer to its post-show review yet. */
  reviewCandidates(from: Date, to: Date): Promise<ReviewCandidate[]>
  /** The shows behind those candidates, with their timetables and festivals, plus the other days of those festivals. */
  reviewShows(from: Date, to: Date): Promise<ReviewShowRow[]>
  /** Planned sets starting in the window (at most 48 hours) on a different stage than the member's previous planned set. */
  festivalCandidates(from: Date, to: Date): Promise<FestivalCandidate[]>
  /** Active members who answered Going or Maybe, without a secured ticket, for each live presale starting in the window (at most 48 hours). */
  presaleCandidates(from: Date, to: Date): Promise<PresaleCandidate[]>
  /** Upcoming shows listing an artist a member put on their bucket list with alerts on (the member's own choice, off by default). */
  bucketListCandidates(now: Date): Promise<BucketListCandidate[]>
  /** The shows to announce as new now, with the members to tell. Marks them announced; a repeat within 15 minutes answers the same. */
  newShows(now: Date): Promise<NewShow[]>
  startRun(job: string, leaseSeconds: number): Promise<string | null>
  finishRun(id: string, status: 'succeeded' | 'failed' | 'skipped', summary: Record<string, number | string[]>, errorCode?: string): Promise<void>
  maintenance(): Promise<Record<string, number>>
}
