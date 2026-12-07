// Recap artwork (MAINT-08.4): which flyers an export loads, and how many.

/** A flyer address and how many attended shows use it. */
export interface ArtworkFlyer { url: string; shows: number }
export interface GatherOptions { pool?: number; concurrency?: number; attempts?: number; proceed?: () => boolean }
export interface Gathered<T> { flyers: Array<T & { shows: number }>; failed: number; requested: number; stopped: boolean }

/** The most flyers a wall shows in each format, and the most one export ever loads. */
export const WALL_CAP = { square: 9, portrait: 16, story: 20 } as const
export const WALL_POOL = 20

/** `count` items spread evenly across the list, in order. The same list always gives the same choice. */
export function spread<T>(items: readonly T[], count: number): T[] {
  if (items.length <= count) return [...items]
  return Array.from({ length: count }, (_, i) => items[Math.floor(((i + 0.5) * items.length) / count)])
}

/**
 * Loads at most `WALL_POOL` usable flyers: an even spread across the year first, then, for every one that
 * fails, the next unused flyer. The same picture under two addresses is kept once and stands for both addresses'
 * shows. `attempts` bounds the requests, so a member with hundreds of broken flyers cannot cause hundreds of
 * downloads, and `proceed` stops further requests once the export has run out of time or been closed.
 */
export async function gatherFlyers<T extends { signature: string }>(
  sources: readonly ArtworkFlyer[],
  load: (url: string) => Promise<T | null>,
  { pool = WALL_POOL, concurrency = 4, attempts = Math.ceil(WALL_POOL * 1.5), proceed = () => true }: GatherOptions = {},
): Promise<Gathered<T>> {
  const first = spread(sources.map((_, i) => i), pool)
  const chosen = new Set(first)
  const queue = [...first, ...sources.map((_, i) => i).filter((i) => !chosen.has(i))].slice(0, attempts)
  const loaded: Array<{ index: number; flyer: T & { shows: number } }> = []
  const signatures = new Map<string, T & { shows: number }>()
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
      const same = signatures.get(result.signature)
      if (same) { same.shows += sources[batch[i]].shows; return }
      const flyer = { ...result, shows: sources[batch[i]].shows }
      signatures.set(flyer.signature, flyer)
      loaded.push({ index: batch[i], flyer })
    })
  }
  return { flyers: loaded.sort((a, b) => a.index - b.index).map((entry) => entry.flyer), failed, requested, stopped }
}
