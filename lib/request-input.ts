// Request input helpers for the older API routes (G-29, Bundle 3). Additive: routes that already validate their input
// (Zod schemas, lib/validation.ts) are not changed.
import { uuidParam } from '@/lib/api-schemas'

/**
 * The JSON body when it is a plain object, otherwise null: malformed JSON, an empty body, `null`, a number, a string or an
 * array. The caller answers 400 before any lookup or write, so a bad body never becomes a 500 or an unhandled rejection.
 */
// Values stay `any`, as `request.json()` returned them: every route validates each field it uses before it is stored.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function readJsonObject(request: Request): Promise<Record<string, any> | null> {
  let body: unknown
  try { body = await request.json() } catch { return null }
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return body !== null && typeof body === 'object' && !Array.isArray(body) ? body as Record<string, any> : null
}

/**
 * An optional identifier: absent, null or an empty string mean "none" (null); anything else must be a UUID.
 * Rejecting it here keeps a malformed value from reaching a uuid column, where it would fail as a 500.
 */
export function optionalUuid(value: unknown): { ok: true; value: string | null } | { ok: false } {
  if (value === undefined || value === null || value === '') return { ok: true, value: null }
  const parsed = uuidParam.safeParse(value)
  return parsed.success ? { ok: true, value: parsed.data } : { ok: false }
}

/** A contains-pattern for ilike in which `%`, `_` and `\` in the member's text are literal characters, not wildcards. */
export const containsPattern = (query: string) => `%${query.replace(/[\\%_]/g, (c) => '\\' + c)}%`
