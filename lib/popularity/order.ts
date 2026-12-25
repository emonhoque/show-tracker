// WS-H (FT-0355): which snapshot orders a Recap, and how equals are ordered. Pure and client-safe.

export interface PopularityRow { artist_id: string; year: number; spotify_listeners: number | null }

/**
 * The listeners figure that orders one Recap period, by artist. A period uses the latest snapshot taken in or before its
 * year, so an older Recap keeps the order it had; with none that early, the earliest snapshot stands in. All time uses the
 * latest. An artist without a figure has none (unknown, not zero).
 */
export function popularityByArtist(rows: readonly PopularityRow[], period: number | 'all'): Map<string, number> {
  const chosen = new Map<string, PopularityRow>()
  for (const row of rows) {
    if (row.spotify_listeners === null) continue
    const held = chosen.get(row.artist_id)
    if (!held) { chosen.set(row.artist_id, row); continue }
    const better = period === 'all'
      ? row.year > held.year
      : (row.year <= period && (held.year > period || row.year > held.year)) || (held.year > period && row.year < held.year)
    if (better) chosen.set(row.artist_id, row)
  }
  return new Map([...chosen].map(([id, row]) => [id, row.spotify_listeners as number]))
}

export interface Orderable { count: number; headlined: number; supported: number; popularity: number | null | undefined }

/**
 * Attendance first, then billing (headlined, then supported), then popularity, higher first, unknown last. Equal on all
 * four keeps the existing order (the caller's stable sort), so artists without data stay in the Recap's own order.
 */
export const compareWithPopularity = (a: Orderable, b: Orderable): number =>
  b.count - a.count || b.headlined - a.headlined || b.supported - a.supported
  || (b.popularity ?? -1) - (a.popularity ?? -1)
