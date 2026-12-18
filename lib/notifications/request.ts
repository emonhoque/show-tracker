import { createHash } from 'node:crypto'
import { CATEGORY_IDS, SYSTEM_CATEGORY, type NotificationCategory } from '@/lib/notifications/categories'
import { LIMITS, clip, isInternalPath } from '@/lib/notifications/text'

/*
 * The notification request: the one contract every producer uses (lib/notifications/README.md). A producer decides that
 * something notification-worthy happened and says who it is for, what it says, where it leads, why that member receives
 * it, and a dedup key that is the same every time the same event is reported. The engine decides whether, when and how
 * to deliver it. A producer never talks to a channel: no feature sends push itself.
 *
 * The limits below repeat the database constraints on public.notifications, so a request that passes here is accepted
 * there; the database stays the backstop.
 */

export interface NotificationRequest {
  /** The member it is for (a verified id, never client input). */
  userId: string
  category: NotificationCategory | typeof SYSTEM_CATEGORY
  /** `<area>.<event>` such as `show.changed`; lower case letters, underscores and dots. */
  kind: string
  title: string
  body?: string | null
  /** A path inside the application (`/shows/<id>`), never an address elsewhere. */
  url: string
  /** Why this member received it ("You are going to this show."). Shown on the notification. */
  reason: string
  /** The same string for the same event, so reporting it twice creates one notification. At most 200 characters. */
  dedupKey: string
  /** The subject, so obsolete notifications about it can be withdrawn together (for example `show:<uuid>`). */
  topic?: string | null
  /** When the member should first see it. Default: now. A future time schedules a reminder. */
  visibleAt?: Date
  /** Time-critical: its push ignores quiet hours. */
  urgent?: boolean
}

const KIND = /^[a-z][a-z_]{0,29}(\.[a-z][a-z_]{0,29}){0,2}$/
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export { clip, isInternalPath, LIMITS }

/** A dedup key from parts; long input is shortened with a digest so the key stays within its limit and stays stable. */
export function dedupKey(...parts: Array<string | number>): string {
  const joined = parts.map(String).join(':')
  if (joined.length <= LIMITS.dedupKey) return joined
  return `${joined.slice(0, LIMITS.dedupKey - 17)}:${createHash('sha256').update(joined).digest('hex').slice(0, 16)}`
}

export type RequestCheck = { ok: true; value: NotificationRequest } | { ok: false; error: string }

/** Validates and normalizes a request. Never throws; an invalid request is a producer bug and is reported, not delivered. */
export function checkRequest(input: NotificationRequest): RequestCheck {
  if (!UUID.test(input.userId)) return { ok: false, error: 'The recipient is not a member id.' }
  if (input.category !== SYSTEM_CATEGORY && !(CATEGORY_IDS as readonly string[]).includes(input.category)) return { ok: false, error: `Unknown category ${String(input.category)}.` }
  if (!KIND.test(input.kind)) return { ok: false, error: 'The kind must look like area.event.' }
  const title = clip(input.title ?? '', LIMITS.title)
  const reason = clip(input.reason ?? '', LIMITS.reason)
  const body = input.body ? clip(input.body, LIMITS.body) : null
  if (!title) return { ok: false, error: 'A notification needs a title.' }
  if (!reason) return { ok: false, error: 'A notification needs the reason the member receives it.' }
  if (!isInternalPath(input.url)) return { ok: false, error: 'The link must be a path inside the application.' }
  if (!input.dedupKey || input.dedupKey.length > LIMITS.dedupKey) return { ok: false, error: 'The dedup key is missing or longer than 200 characters.' }
  if (input.topic != null && (input.topic.length < 1 || input.topic.length > LIMITS.topic)) return { ok: false, error: 'The topic is longer than 120 characters.' }
  if (input.visibleAt && Number.isNaN(input.visibleAt.getTime())) return { ok: false, error: 'The visible time is not a date.' }
  return { ok: true, value: { ...input, title, body, reason, topic: input.topic ?? null } }
}
