// WS-H (FT-0355): the body of a batch request. The year is always chosen, never derived from the date of the request, and only
// the current calendar year (Eastern) or the one before can be targeted. Pure and client-safe.

export type PopularityMode = 'resume' | 'refresh'

/** `begin` is true only on the first batch of a run: it is the only request that may start a new refresh. */
export function parsePopularityRequest(body: unknown, currentYear: number): { year: number; mode: PopularityMode; begin: boolean } | null {
  if (!body || typeof body !== 'object') return null
  const { year, mode, begin } = body as { year?: unknown; mode?: unknown; begin?: unknown }
  if (typeof year !== 'number' || !Number.isInteger(year) || (year !== currentYear && year !== currentYear - 1)) return null
  if (mode !== 'resume' && mode !== 'refresh') return null
  return { year, mode, begin: begin === true }
}
