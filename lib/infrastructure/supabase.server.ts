import 'server-only'
import { requestProvider, type ProviderFailure } from '@/lib/integrations/request.server'
import type { InfrastructureReading, Unavailable } from './figures'

/*
 * What Supabase says about its own use: the usage meters of its Management API (supabase.com/docs/reference/api/v2-get-organization-usage-meter and
 * v2-get-usage-meter-catalog, read 2026-12-31). Both are marked Alpha there, so an answer of another form is told as unreadable and never guessed at.
 *
 *   SUPABASE_USAGE_TOKEN    a SCOPED personal access token for the one organization, with "Usage analytics: Read only" and "Organization settings: Read only". Secret.
 *   SUPABASE_ORGANIZATION   the organization's slug, as in the dashboard's address
 *
 * Scoped tokens begin with sbp_fc. Every other one can do whatever its owner can, in every project, and is refused here before anything is sent.
 */
const BASE = 'https://api.supabase.com/v2'
const LIMIT_MS = 8000

export type UsageKey = { ready: true; token: string; organization: string; project: string } | { ready: false; why: Unavailable }

export function readUsageKey(env: Record<string, string | undefined> = process.env): UsageKey {
  const token = env.SUPABASE_USAGE_TOKEN?.trim(), organization = env.SUPABASE_ORGANIZATION?.trim()
  if (!token) return { ready: false, why: 'not_set_up' }
  if (!/^sbp_fc[A-Za-z0-9_-]{10,200}$/.test(token)) return { ready: false, why: 'too_broad' }
  const project = env.SUPABASE_URL && URL.parse(env.SUPABASE_URL)?.hostname.match(/^([a-z0-9]{20})\.supabase\.co$/)?.[1]
  if (!organization || !/^[a-z0-9-]{3,64}$/.test(organization) || !project) return { ready: false, why: 'not_set_up' }
  return { ready: true, token, organization, project }
}

export const whyOf = ({ kind, status }: ProviderFailure): Unavailable =>
  kind === 'rate_limited' ? 'rate_limited' : kind === 'bad_response' || kind === 'not_found' ? 'unreadable' : kind === 'rejected' ? status === 401 || status === 403 ? 'refused' : 'unreadable' : 'no_answer'

const record = (value: unknown): Record<string, unknown> => { if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('form'); return value as Record<string, unknown> }
const list = (value: unknown): unknown[] => { if (!Array.isArray(value)) throw new Error('form'); return value }
const quantityOf = (value: unknown): number => { if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) throw new Error('form'); return value }

export interface Meter { unit: string; divisor: number }
/** The units of the meters, as the provider names them. */
export function metersOf(body: unknown): Record<string, Meter> {
  return Object.fromEntries(list(record(body).data).map((row) => {
    const { id, attributes } = record(row), { display_unit: unit, display_divisor: divisor } = record(attributes)
    if (typeof id !== 'string' || typeof unit !== 'string' || unit.length > 24 || /[^\w \-/%.]/.test(unit) || typeof divisor !== 'number' || !(divisor > 0)) throw new Error('form')
    return [id, { unit, divisor }]
  }))
}

const KINDS = { last: 'now', max: 'highest', sum: 'sum' } as const
export function meterReading(body: unknown, id: string, meter: Meter): InfrastructureReading {
  const data = record(record(body).data), { aggregation, summary, buckets } = record(data.attributes)
  const kind = typeof aggregation === 'string' && Object.hasOwn(KINDS, aggregation) ? KINDS[aggregation as keyof typeof KINDS] : null
  if (data.id !== id || !kind) throw new Error('form')
  const inUnit = (value: unknown) => quantityOf(value) / meter.divisor
  return {
    state: 'read', kind, unit: meter.unit, quantity: inUnit(record(summary).quantity),
    course: list(buckets).map((row) => { const { start_at: from, quantity } = record(row); if (typeof from !== 'string' || Number.isNaN(Date.parse(from))) throw new Error('form'); return { from, quantity: inUnit(quantity) } }),
  }
}

/** Reads the meters, one request for each and one for their units. Nothing is repeated: a figure that fails says why. */
export async function readMeters(ids: readonly string[], { now, days, key = readUsageKey(), fetch }: { now: Date; days: number; key?: UsageKey; fetch?: typeof globalThis.fetch }): Promise<Record<string, InfrastructureReading>> {
  const all = (why: Unavailable) => Object.fromEntries(ids.map((id) => [id, { state: 'unavailable' as const, why }]))
  if (!key.ready) return all(key.why)
  const ask = <T>(path: string, parse: (body: unknown) => T) => requestProvider({
    provider: 'Supabase usage', url: `${BASE}${path}`, timeoutMs: LIMIT_MS, parse, fetch, init: { headers: { Authorization: `Bearer ${key.token}` }, cache: 'no-store', redirect: 'error' },
  })
  const units = await ask('/public/usage-meter-catalog', metersOf)
  if (!units.ok) return all(whyOf(units.failure))
  const time = new URLSearchParams({ start_at: new Date(now.getTime() - days * 86_400_000).toISOString(), end_at: now.toISOString(), project_refs: key.project })
  return Object.fromEntries(await Promise.all(ids.map(async (id): Promise<[string, InfrastructureReading]> => {
    const meter = units.value[id]
    if (!meter) return [id, { state: 'unavailable', why: 'unreadable' }]
    const answer = await ask(`/organizations/${key.organization}/usage/meters/${id}?${time}`, (body) => meterReading(body, id, meter))
    return [id, answer.ok ? answer.value : { state: 'unavailable', why: whyOf(answer.failure) }]
  })))
}
