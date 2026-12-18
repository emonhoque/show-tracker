import { createHash } from 'node:crypto'
import { SYSTEM_CATEGORY, isNotificationCategory } from '@/lib/notifications/categories'
import { categoryWanted } from '@/lib/notifications/preferences'
import { checkRequest, type NotificationRequest } from '@/lib/notifications/request'
import type { ClaimedDelivery, NewDelivery, NewNotification, NotificationStore } from '@/lib/notifications/store'
import { pushText } from '@/lib/notifications/templates'
import { pushableAt } from '@/lib/notifications/timing'

/*
 * The engine: it decides whether, when and how a notification is delivered. Producers hand it requests; channels (the
 * in-app history and the push sender) never see a producer. Three steps, each safe to repeat:
 *
 *   produce    a request becomes a notification row for each recipient who wants the category, once per dedup key;
 *   plan       a visible notification becomes one push delivery per device of a member who wants push, held until quiet
 *              hours end unless it is urgent;
 *   send       due deliveries are leased, pushed, and recorded with the outcome code.
 *
 * Nothing here reaches the network except through the PushSender it is given, and nothing here knows a Supabase client.
 */

export interface ProduceSummary {
  created: number
  /** Requests refused as malformed: a producer bug, never member input. */
  invalid: number
  /** Skipped because the member turned the category off in both channels. */
  off: number
  /** Skipped because the account is not an active member. */
  notMember: number
  /** Already reported earlier (same member and dedup key). */
  duplicates: number
}

const BATCH = 200
const chunks = <T>(items: readonly T[], size: number) => Array.from({ length: Math.ceil(items.length / size) }, (_, i) => items.slice(i * size, (i + 1) * size))

/**
 * Creates the notifications a set of requests call for. A request names one member; a producer with an audience builds one
 * request per member. Choices are read once per member for the whole batch.
 */
export async function produce(store: NotificationStore, requests: readonly NotificationRequest[], now: Date = new Date()): Promise<ProduceSummary> {
  const summary: ProduceSummary = { created: 0, invalid: 0, off: 0, notMember: 0, duplicates: 0 }
  const valid: NotificationRequest[] = []
  for (const request of requests) {
    const checked = checkRequest(request)
    if (!checked.ok) {
      // The kind and the reason of the refusal identify the producer's bug; the content never goes to a log.
      console.error(`Notification request refused (${typeof request.kind === 'string' ? request.kind : 'unknown'}): ${checked.error}`)
      summary.invalid += 1
    } else valid.push(checked.value)
  }
  if (!valid.length) return summary

  const members = await store.members([...new Set(valid.map((request) => request.userId))])
  const rows: NewNotification[] = []
  for (const request of valid) {
    const member = members.get(request.userId)
    if (!member) { summary.notMember += 1; continue }
    // A system notification (the member's own test) is not a category they control; it goes to the member who asked.
    const choice = request.category === SYSTEM_CATEGORY ? { inApp: true, push: true }
      : isNotificationCategory(request.category) ? member.choices[request.category] : { inApp: false, push: false }
    if (!categoryWanted(choice)) { summary.off += 1; continue }
    rows.push({
      user_id: request.userId, category: request.category, kind: request.kind, title: request.title, body: request.body ?? null,
      url: request.url, reason: request.reason, topic: request.topic ?? null, dedup_key: request.dedupKey,
      in_app: choice.inApp, urgent: request.urgent === true, visible_at: (request.visibleAt ?? now).toISOString(),
    })
  }
  for (const batch of chunks(rows, BATCH)) summary.created += await store.insertNotifications(batch)
  summary.duplicates = rows.length - summary.created
  return summary
}

export interface PlanSummary {
  notifications: number
  deliveries: number
  /** Deliveries scheduled later than now because the member's quiet hours were running. */
  held: number
}

/**
 * Plans the push of every visible notification not planned yet. The member's current choice decides: a category turned off
 * since the notification was created sends nothing, and a notification the member already read or dismissed needs no push.
 * While push is not configured (`pushAvailable` false) nothing is planned but the notifications are still marked planned, so
 * enabling push later never pushes what has long been seen.
 */
export async function planDeliveries(store: NotificationStore, now: Date = new Date(), limit = 200, pushAvailable = true): Promise<PlanSummary> {
  const rows = await store.unplanned(now, limit)
  const summary: PlanSummary = { notifications: rows.length, deliveries: 0, held: 0 }
  if (!rows.length) return summary
  const userIds = [...new Set(rows.map((row) => row.user_id))]
  const [members, devices] = await Promise.all([store.members(userIds), store.devices(userIds)])
  const deliveries: NewDelivery[] = []
  for (const row of rows) {
    const member = members.get(row.user_id)
    if (!member || row.read_at || row.dismissed_at) continue
    const wantsPush = pushAvailable
      && (row.category === SYSTEM_CATEGORY || (isNotificationCategory(row.category) && member.choices[row.category].push))
    if (!wantsPush) continue
    const base = new Date(Math.max(now.getTime(), new Date(row.visible_at).getTime()))
    const at = pushableAt(base, member.settings, row.urgent)
    for (const subscription of devices.get(row.user_id) ?? []) {
      deliveries.push({ notification_id: row.id, user_id: row.user_id, subscription_id: subscription, scheduled_for: at.toISOString() })
      summary.deliveries += 1
      if (at.getTime() > base.getTime()) summary.held += 1
    }
  }
  await store.planned(deliveries, rows.map((row) => row.id), now)
  return summary
}

/** What the sender is asked to deliver. The text is already decided: the sender adds nothing and reads nothing. */
export interface PushMessage {
  title: string
  body: string
  /** Where tapping it leads: a path inside the application. */
  url: string
  /** Collapses a repeat of the same notification on the device. */
  tag: string
  urgent: boolean
  /** Seconds the push service may hold it while the device is offline. */
  ttl: number
}
export interface PushTarget { endpoint: string; p256dh: string; auth: string }
export type PushResult =
  | { status: 'sent' }
  /** The push service says this device is unsubscribed for good. */
  | { status: 'gone' }
  /** A temporary refusal or a network failure: try again, after `retryAfterSeconds` if the service said so. */
  | { status: 'retry'; code: string; retryAfterSeconds?: number }
  /** A permanent refusal other than gone. */
  | { status: 'failed'; code: string }
export interface PushSender { send(target: PushTarget, message: PushMessage): Promise<PushResult> }

export const PUSH_TTL_SECONDS = { normal: 6 * 3600, urgent: 3600 } as const

export function messageFor(delivery: ClaimedDelivery): PushMessage {
  const { notification } = delivery
  const text = pushText(notification, delivery.lock_screen_details)
  return {
    ...text,
    url: notification.url,
    tag: createHash('sha256').update(notification.dedup_key).digest('hex').slice(0, 24),
    urgent: notification.urgent,
    ttl: notification.urgent ? PUSH_TTL_SECONDS.urgent : PUSH_TTL_SECONDS.normal,
  }
}

export interface SendSummary { claimed: number; sent: number; retried: number; gone: number; failed: number }

/** Sends due deliveries until none are left or the deadline passes. Each is recorded with its outcome whatever happens. */
export async function sendDue(store: NotificationStore, sender: PushSender, options: { deadline: number; batch?: number; concurrency?: number } = { deadline: Date.now() + 40_000 }): Promise<SendSummary> {
  const summary: SendSummary = { claimed: 0, sent: 0, retried: 0, gone: 0, failed: 0 }
  const batch = options.batch ?? 20
  const concurrency = options.concurrency ?? 5
  while (Date.now() < options.deadline) {
    const claimed = await store.claimDeliveries(batch)
    if (!claimed.length) break
    summary.claimed += claimed.length
    const queue = [...claimed]
    await Promise.all(Array.from({ length: Math.min(concurrency, queue.length) }, async () => {
      for (let delivery = queue.shift(); delivery; delivery = queue.shift()) {
        let result: PushResult
        try {
          result = await sender.send(delivery.subscription, messageFor(delivery))
        } catch {
          result = { status: 'retry', code: 'sender_error' }
        }
        if (result.status === 'sent') { summary.sent += 1; await store.completeDelivery(delivery.delivery_id, 'sent') }
        else if (result.status === 'gone') { summary.gone += 1; await store.completeDelivery(delivery.delivery_id, 'gone') }
        else if (result.status === 'retry') { summary.retried += 1; await store.completeDelivery(delivery.delivery_id, 'retry', result.code, result.retryAfterSeconds) }
        else { summary.failed += 1; await store.completeDelivery(delivery.delivery_id, 'failed', result.code) }
      }
    }))
    if (claimed.length < batch) break
  }
  return summary
}
