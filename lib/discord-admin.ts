// FT-0317 (DEC-607): the Discord administration model. Pure and client-safe; the routes and the Discord tab share it. It holds
// the shape of what the database functions return (admin_discord_settings, admin_discord_deliveries), the validation of what an
// administrator may set (the same rules the functions enforce, so a mistake is explained before it is sent), and the wording of
// what is in effect. No credential, token or secret exists in this model: the application holds no bot token. The only
// "health" is the time a bot last asked for work, which shows that its delivery loop ran and nothing about Discord itself.
import { z } from 'zod'
import { formatAdminTimestamp } from '@/lib/admin-time'

export const DISCORD_KINDS = ['shows', 'presales', 'releases', 'birthdays'] as const
export type DiscordKind = (typeof DISCORD_KINDS)[number]
/** Kinds with a delivery ledger. Birthdays are posted from their own history and keep no queue. */
export const LEDGER_KINDS = ['shows', 'presales', 'releases'] as const
export type LedgerKind = (typeof LEDGER_KINDS)[number]
export const DELIVERY_STATUSES = ['pending', 'claiming', 'sent', 'failed', 'uncertain', 'cancelled'] as const
export type DeliveryStatus = (typeof DELIVERY_STATUSES)[number]

export const KIND_LABELS: Record<DiscordKind, string> = {
  shows: 'Show announcements', presales: 'Presale announcements', releases: 'Music releases', birthdays: 'Birthdays',
}
export const STATUS_LABELS: Record<DeliveryStatus, string> = {
  pending: 'Pending', claiming: 'Being delivered', sent: 'Sent', failed: 'Failed', uncertain: 'Uncertain', cancelled: 'Cancelled',
}
/** The three bots and the ledger each one drains. Beep Boop also posts birthdays, which keep no queue. */
export const DISCORD_BOTS: ReadonlyArray<{ kind: LedgerKind; name: string; does: string }> = [
  { kind: 'releases', name: 'Beep Boop', does: 'Announces new releases from tracked artists. Also posts birthdays, which keep no queue.' },
  { kind: 'shows', name: 'Event Bot', does: 'Announces upcoming shows. It stays off until the Shows channel is set.' },
  { kind: 'presales', name: 'QueueAnon', does: 'Announces presales and sends their reminders.' },
]

export const DEFAULT_TIME_ZONE = 'America/New_York'
export const DELIVERY_PAGE_SIZE = 25

/** A Discord id (snowflake): digits only. The database accepts 15 to 25 digits (contract 3A). */
export const SNOWFLAKE = /^[0-9]{15,25}$/
const DAY = /^\d{4}-\d{2}-\d{2}$/

export const isSnowflake = (value: string) => SNOWFLAKE.test(value)

/** A message for a value that is not a Discord id, or null. Empty is allowed here: the caller decides whether it is required. */
export function snowflakeError(value: string, what: string): string | null {
  const text = value.trim()
  if (text === '') return null
  if (!/^[0-9]+$/.test(text)) return `${what} must be digits only. Copy it with Developer Mode on (right-click, Copy ID).`
  if (text.length < 15 || text.length > 25) return `${what} must be 15 to 25 digits long.`
  return null
}

export function isTimeZone(value: string): boolean {
  if (value.length < 1 || value.length > 64 || !/^[A-Za-z][A-Za-z0-9_+-]*(\/[A-Za-z0-9_+-]+)*$/.test(value)) return false
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: value })
    return true
  } catch {
    return false
  }
}

export const timeZoneError = (value: string) => (value.trim() === '' || isTimeZone(value.trim()) ? null : 'Use a time zone name such as America/New_York.')

/** Today in New York as YYYY-MM-DD: the release boundary may not be set earlier than this (the database rule). */
export function todayInNewYork(now: Date = new Date()): string {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: DEFAULT_TIME_ZONE, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(now)
  const get = (type: string) => parts.find((part) => part.type === type)?.value ?? ''
  return `${get('year')}-${get('month')}-${get('day')}`
}

export function isCalendarDay(value: string): boolean {
  if (!DAY.test(value)) return false
  const date = new Date(`${value}T00:00:00Z`)
  return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(value)
}

// -- What the database returns --------------------------------------------------------------------------------------

export interface DiscordServerRecord { guild_id: string; time_zone: string; updated_at: string | null }
export interface DiscordDestinationRecord {
  channel_id: string | null
  role_id: string | null
  announce_from: string | null
  time_zone: string | null
  /** The channel the bot would use: the kind's own, or for presales the shows channel. Null: nothing is announced. */
  resolved_channel_id: string | null
  updated_at: string | null
}
export interface DiscordBotRecord {
  last_claim_at: string | null
  pending: number
  claiming: number
  sent: number
  failed: number
  uncertain: number
  cancelled: number
}
export interface DiscordSettings {
  server: DiscordServerRecord | null
  destinations: Record<DiscordKind, DiscordDestinationRecord>
  bots: Record<LedgerKind, DiscordBotRecord>
  /** VERCEL_ENV, or "local". Bots deliver only for the production database (DEC-020). */
  environment: string
}

const text = z.string().nullable().catch(null)
const count = z.coerce.number().int().min(0).catch(0)
const destinationSchema = z.object({
  channel_id: text, role_id: text, announce_from: text, time_zone: text, resolved_channel_id: text, updated_at: text,
}).catch({ channel_id: null, role_id: null, announce_from: null, time_zone: null, resolved_channel_id: null, updated_at: null })
const botSchema = z.object({
  last_claim_at: text, pending: count, claiming: count, sent: count, failed: count, uncertain: count, cancelled: count,
}).catch({ last_claim_at: null, pending: 0, claiming: 0, sent: 0, failed: 0, uncertain: 0, cancelled: 0 })
const settingsSchema = z.object({
  server: z.object({ guild_id: z.string(), time_zone: z.string(), updated_at: text }).nullable().catch(null),
  destinations: z.record(z.string(), z.unknown()).catch({}),
  bots: z.record(z.string(), z.unknown()).catch({}),
})

/** The administrator's settings as the page uses them, from the function's answer. A missing part reads as not set. */
export function parseDiscordSettings(raw: unknown, environment: string): DiscordSettings | null {
  const parsed = settingsSchema.safeParse(raw)
  if (!parsed.success) return null
  const destinations = Object.fromEntries(DISCORD_KINDS.map((kind) => [kind, destinationSchema.parse(parsed.data.destinations[kind])])) as Record<DiscordKind, DiscordDestinationRecord>
  const bots = Object.fromEntries(LEDGER_KINDS.map((kind) => [kind, botSchema.parse(parsed.data.bots[kind])])) as Record<LedgerKind, DiscordBotRecord>
  return { server: parsed.data.server, destinations, bots, environment }
}

export interface DeliveryRow {
  kind: LedgerKind
  title: string
  status: DeliveryStatus
  scheduled_for: string | null
  next_attempt_at: string | null
  sent_at: string | null
  attempts: number
  last_error: string | null
}
export interface DeliveryPage { rows: DeliveryRow[]; total: number; page: number; page_size: number }

const iso = z.string().nullable().catch(null)
const deliverySchema = z.object({
  kind: z.enum(LEDGER_KINDS), title: z.string().catch(''), status: z.enum(DELIVERY_STATUSES),
  scheduled_for: iso, next_attempt_at: iso, sent_at: iso, attempts: count, last_error: z.string().nullable().catch(null),
  total: z.coerce.number().int().min(0).catch(0),
})

/** The delivery rows of one page. A row the model does not know is left out, never shown half-read. Long errors are cut. */
export function parseDeliveries(raw: unknown, page: number): DeliveryPage {
  const rows: DeliveryRow[] = []
  let total = 0
  for (const item of Array.isArray(raw) ? raw : []) {
    const parsed = deliverySchema.safeParse(item)
    if (!parsed.success) continue
    const { total: size, last_error, ...row } = parsed.data
    total = Math.max(total, size)
    rows.push({ ...row, last_error: last_error === null ? null : last_error.slice(0, 500) })
  }
  return { rows, total, page, page_size: DELIVERY_PAGE_SIZE }
}

// -- What an administrator may set -----------------------------------------------------------------------------------

const blankToNull = (value: unknown) => (typeof value === 'string' ? (value.trim() === '' ? null : value.trim()) : value)
const optionalId = (what: string) => z.preprocess(blankToNull, z.string().regex(SNOWFLAKE, `${what} must be 15 to 25 digits`).nullable())

export const serverInputSchema = z.strictObject({
  guild_id: z.preprocess((value) => (typeof value === 'string' ? value.trim() : value), z.string().regex(SNOWFLAKE, 'The server id must be 15 to 25 digits')),
  time_zone: z.preprocess(blankToNull, z.string().refine(isTimeZone, 'Use a time zone name such as America/New_York').nullable()).optional(),
  /** True when the administrator confirmed a change of where announcements go. */
  confirmed: z.boolean().optional(),
})
export type ServerInput = z.infer<typeof serverInputSchema>

export const destinationInputSchema = z.strictObject({
  kind: z.enum(DISCORD_KINDS),
  /** Every save names the channel (null clears it): the destination is replaced as a whole. */
  channel_id: optionalId('The channel id'),
  role_id: optionalId('The role id').optional(),
  announce_from: z.preprocess(blankToNull, z.string().refine(isCalendarDay, 'Use a date such as 2026-12-31').nullable()).optional(),
  time_zone: z.preprocess(blankToNull, z.string().refine(isTimeZone, 'Use a time zone name such as America/New_York').nullable()).optional(),
  confirmed: z.boolean().optional(),
}).superRefine((value, context) => {
  const fail = (path: string, message: string) => context.addIssue({ code: 'custom', path: [path], message })
  if (value.kind === 'birthdays' && value.role_id) fail('role_id', 'Birthdays are announced without a mention role')
  if (value.kind !== 'birthdays' && value.time_zone) fail('time_zone', 'Only birthdays have a time zone of their own')
  if (value.kind !== 'releases' && value.announce_from) fail('announce_from', 'Only music releases have a boundary date')
})
export type DestinationInput = z.infer<typeof destinationInputSchema>

/** The delivery filters of the history: the same values the database accepts. */
export const deliveryQuerySchema = z.strictObject({
  kind: z.enum(LEDGER_KINDS).optional(),
  status: z.enum(DELIVERY_STATUSES).optional(),
  page: z.coerce.number().int().min(1).max(10_000).default(1),
})

// -- What is in effect ------------------------------------------------------------------------------------------------

export type EffectiveChannel =
  | { state: 'not_set' }
  | { state: 'no_server'; channel: string }
  | { state: 'own'; channel: string }
  | { state: 'fallback'; channel: string }

/** Where a kind is announced, with the documented fallback: presales without a channel of their own use the shows channel. */
export function effectiveChannel(kind: DiscordKind, settings: DiscordSettings): EffectiveChannel {
  const own = settings.destinations[kind].channel_id
  const shows = settings.destinations.shows.channel_id
  const candidate = own ?? (kind === 'presales' ? shows : null)
  if (!candidate) return { state: 'not_set' }
  if (!settings.server) return { state: 'no_server', channel: candidate }
  return own ? { state: 'own', channel: own } : { state: 'fallback', channel: candidate }
}

/** One sentence for the effective channel. "Not set" always says nothing is announced. */
export function effectiveChannelText(kind: DiscordKind, settings: DiscordSettings): string {
  const effective = effectiveChannel(kind, settings)
  if (effective.state === 'not_set') {
    return kind === 'presales' ? 'Not set: nothing is announced. Presales use the shows channel when they have none of their own, and that is not set either.' : 'Not set: nothing is announced.'
  }
  if (effective.state === 'no_server') return `Channel ${effective.channel} is saved, but no server is set: nothing is announced until a server is set.`
  if (effective.state === 'fallback') return `Channel ${effective.channel}, the shows channel (no channel of its own is set).`
  return `Channel ${effective.channel}`
}

export type BotPhase = 'not_set_up' | 'not_active' | 'asked'
export interface BotActivity { phase: BotPhase; label: string; text: string }

/**
 * What the records say about one bot, and nothing more (DEC-617). A bot with no channel to post to, or no server, is "Not set
 * up yet"; one that is set up but has never asked for work is "Not active". Both are normal and neutral: Event Bot is meant to
 * stay off until the owner turns it on. Only a recorded last-claim time is shown as evidence, and it is never called health.
 */
export function botActivity(kind: LedgerKind, settings: DiscordSettings, now: string): BotActivity {
  const channel = kind === 'releases'
    ? settings.destinations.releases.channel_id ?? settings.destinations.birthdays.channel_id
    : kind === 'shows' ? settings.destinations.shows.channel_id : effectiveChannel('presales', settings).state === 'not_set' ? null : 'set'
  const last = settings.bots[kind].last_claim_at
  if (!channel || !settings.server) return { phase: 'not_set_up', label: 'Not set up yet', text: 'Not set up yet' }
  if (!last) return { phase: 'not_active', label: 'Not active', text: 'Not active: it has not asked for work yet' }
  const since = agoText(last, now)
  return { phase: 'asked', label: 'Has asked for work', text: `${formatAdminTimestamp(last)}${since ? ` (${since})` : ''}` }
}

/** Presale announcements are not posted when Presales has no channel and Shows is unset too (the fallback has nothing to use). */
export const presalesHaveNoChannel = (settings: DiscordSettings, presalesChannel: string | null = settings.destinations.presales.channel_id) =>
  !presalesChannel && !settings.destinations.shows.channel_id

export interface Attention { pending: number; failed: number; uncertain: number }
/** Queue counts over every ledger. These are counts of rows, not a health judgement. */
export function attentionCounts(settings: DiscordSettings): Attention {
  const total: Attention = { pending: 0, failed: 0, uncertain: 0 }
  for (const kind of LEDGER_KINDS) {
    total.pending += settings.bots[kind].pending
    total.failed += settings.bots[kind].failed
    total.uncertain += settings.bots[kind].uncertain
  }
  return total
}

/** Whether saving this destination moves where announcements go: the channel changes (first set and clearing included). */
export function changesChannel(current: string | null, next: string | null): boolean {
  return (current ?? null) !== (next ?? null)
}
export function changesServer(current: DiscordServerRecord | null, guildId: string): boolean {
  return (current?.guild_id ?? null) !== guildId
}

/** "just now", "5 minutes ago", "3 hours ago", "2 days ago". For the time a bot last asked for work. */
export function agoText(from: string | null, now: string): string | null {
  if (!from) return null
  const ms = Date.parse(now) - Date.parse(from)
  if (!Number.isFinite(ms)) return null
  const minutes = Math.max(0, Math.floor(ms / 60_000))
  if (minutes < 1) return 'just now'
  if (minutes < 60) return `${minutes} ${minutes === 1 ? 'minute' : 'minutes'} ago`
  const hours = Math.floor(minutes / 60)
  if (hours < 48) return `${hours} ${hours === 1 ? 'hour' : 'hours'} ago`
  const days = Math.floor(hours / 24)
  return `${days} days ago`
}
