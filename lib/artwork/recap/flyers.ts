// Recap artwork (MAINT-08.4, MAINT-14): which flyers an export loads, and how many.

/** A flyer address, how many attended shows use it, and (for All time) its show's year. */
export interface ArtworkFlyer { url: string; shows: number; year?: number }
export interface GatherOptions { wanted?: readonly number[]; pool?: number; concurrency?: number; attempts?: number; proceed?: () => boolean }
export interface Gathered<T> { flyers: Array<T & { shows: number; year?: number; url: string }>; failed: number; requested: number; stopped: boolean }

/** The most flyers a wall shows in each format, and the most one export ever loads. */
export const WALL_CAP = { square: 9, portrait: 16, story: 20 } as const
export const WALL_POOL = 20

/** `count` items spread evenly across the list, in order. The same list always gives the same choice. */
export function spread<T>(items: readonly T[], count: number): T[] {
  if (items.length <= count) return [...items]
  return Array.from({ length: count }, (_, i) => items[Math.floor(((i + 0.5) * items.length) / count)])
}

/**
 * Year-balanced flyer selection (MAINT-14): every year with a flyer gets a place, the rest are shared in proportion
 * to each year's flyers (largest remainder, earlier year first), spread evenly inside the year. With at least as many
 * years as places, the years themselves are spread, one flyer each. Date order is kept.
 */
export function balanceByYear<T extends { year: number }>(items: readonly T[], count: number): T[] {
  if (items.length <= count) return [...items]
  const groups = new Map<number, T[]>()
  for (const item of items) groups.set(item.year, [...(groups.get(item.year) ?? []), item])
  const years = [...groups.keys()].sort((a, b) => a - b)
  if (years.length >= count) return spread(years, count).map((year) => spread(groups.get(year)!, 1)[0])
  const spare = count - years.length
  const rest = items.length - years.length
  const shares = years.map((year) => {
    const exact = rest ? ((groups.get(year)!.length - 1) / rest) * spare : 0
    return { year, seats: 1 + Math.floor(exact), remainder: exact % 1 }
  })
  let left = count - shares.reduce((sum, share) => sum + share.seats, 0)
  for (const share of [...shares].sort((a, b) => b.remainder - a.remainder || a.year - b.year)) {
    if (left <= 0) break
    if (share.seats < groups.get(share.year)!.length) { share.seats++; left-- }
  }
  return shares.flatMap((share) => spread(groups.get(share.year)!, share.seats))
}

/**
 * Loads at most `WALL_POOL` usable flyers: an even spread (or year-balanced spread for All time) first, then, for
 * every one that fails, the next unused flyer. The same picture under two addresses is kept once and stands for both
 * addresses' shows. `attempts` bounds the requests, so a member with hundreds of broken flyers cannot cause hundreds of
 * downloads, and `proceed` stops further requests once the export has run out of time or been closed. `wanted` are the
 * sources a member chose for this wall (FT-0400): they are loaded before any other.
 */
export async function gatherFlyers<T extends { signature: string }>(
  sources: readonly ArtworkFlyer[],
  load: (url: string) => Promise<T | null>,
  { wanted = [], pool = WALL_POOL, concurrency = 4, attempts = Math.ceil(WALL_POOL * 1.5), proceed = () => true }: GatherOptions = {},
): Promise<Gathered<T>> {
  const even = sources.length > 0 && sources.every((source) => source.year !== undefined)
    ? balanceByYear(sources.map((source, index) => ({ index, year: source.year! })), pool).map((entry) => entry.index)
    : spread(sources.map((_, i) => i), pool)
  const first = [...new Set([...wanted, ...even])]
  const chosen = new Set(first)
  const queue = [...first, ...sources.map((_, i) => i).filter((i) => !chosen.has(i))].slice(0, attempts)
  const loaded: Array<{ index: number; flyer: T & { shows: number; year?: number; url: string } }> = []
  const signatures = new Map<string, T & { shows: number; year?: number; url: string }>()
  let next = 0
  let failed = 0
  let requested = 0
  let stopped = false
  while (loaded.length < pool && next < queue.length) {
    if (!proceed()) { stopped = true; break }
    const batch = queue.slice(next, next + Math.min(concurrency, pool - loaded.length))
    next += batch.length
    requested += batch.length
    const results = await Promise.all(batch.map((index) => load(sources[index].url).catch(() => null)))
    results.forEach((result, i) => {
      if (!result) { failed++; return }
      const source = sources[batch[i]]
      const same = signatures.get(result.signature)
      if (same) { same.shows += source.shows; return }
      const flyer = { ...result, shows: source.shows, url: source.url, ...(source.year !== undefined ? { year: source.year } : {}) }
      signatures.set(flyer.signature, flyer)
      loaded.push({ index: batch[i], flyer })
    })
  }
  return { flyers: loaded.sort((a, b) => a.index - b.index).map((entry) => entry.flyer), failed, requested, stopped }
}
