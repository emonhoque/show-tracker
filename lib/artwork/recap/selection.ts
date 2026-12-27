// Recap artwork (FT-0210): which of the member's own flyers a Poster Wall hangs. The wall takes the first flyers of a
// priority list that fit its size. Untouched, that list is the automatic choice (an even spread, year-balanced for
// All time); once the member reorders or leaves flyers out, the list is theirs. It is kept with the account for its
// Recap, by show (FT-0400): readKeptPosters and keepPosters are the two ends of that.
import { balanceByYear, spread, WALL_CAP } from './flyers'

export type WallFormat = keyof typeof WALL_CAP

/** The pool positions an untouched wall hangs, in date order. The same pool always gives the same choice. */
export function automaticWall(pool: readonly { year?: number }[], cap: number, allTime: boolean): number[] {
  const places = pool.map((flyer, index) => ({ index, year: flyer.year }))
  return allTime && places.every((place) => place.year !== undefined)
    ? balanceByYear(places.map((place) => ({ index: place.index, year: place.year! })), cap).map((place) => place.index)
    : spread(places, cap).map((place) => place.index)
}

/**
 * `order` holds every pool position, highest priority first; `left` the positions the member left out. With `all` the
 * member asked for every flyer they kept to be shown, however many: each is then smaller, but none is dropped to fit.
 */
export interface PosterSelection { order: readonly number[]; left: readonly number[]; all?: boolean }

/** The starting point of a change: the flyers now on the wall first, in date order, then the others. */
export function startSelection(pool: readonly { year?: number }[], cap: number, allTime: boolean): PosterSelection {
  const hung = automaticWall(pool, cap, allTime)
  const taken = new Set(hung)
  return { order: [...hung, ...pool.map((_, index) => index).filter((index) => !taken.has(index))], left: [] }
}

export const included = (selection: PosterSelection) => selection.order.filter((index) => !selection.left.includes(index))

/** Moves one flyer a place earlier (-1) or later (1) among those the member kept: one left out between them is passed over. */
export function movePoster(selection: PosterSelection, index: number, by: -1 | 1): PosterSelection {
  const at = selection.order.indexOf(index)
  let to = at + by
  while (selection.left.includes(selection.order[to])) to += by
  if (at < 0 || to < 0 || to >= selection.order.length) return selection
  const order = [...selection.order]
  ;[order[at], order[to]] = [order[to], order[at]]
  return { ...selection, order }
}

/** Leaves a flyer out, or brings it back. The last flyer on the list cannot be left out: a wall needs one. */
export function togglePoster(selection: PosterSelection, index: number): PosterSelection {
  if (selection.left.includes(index)) return { ...selection, left: selection.left.filter((other) => other !== index) }
  if (included(selection).length <= 1) return selection
  return { ...selection, left: [...selection.left, index] }
}

/** Hangs a flyer that waits because the wall is full: it takes the last place, and the one there is the next to wait. */
export function hangPoster(selection: PosterSelection, index: number, cap: number): PosterSelection {
  const kept = included(selection)
  if (kept.indexOf(index) < cap) return selection
  const order = selection.order.filter((other) => other !== index)
  order.splice(order.indexOf(kept[cap - 1]), 0, index)
  return { ...selection, order }
}

/** A choice as it is kept with the account: each flyer by a show it belongs to. */
export interface KeptPosters { order: string[]; left: string[]; all: boolean }

/** The shows of each flyer of a pool, first the one it is kept by. */
export type PosterShows = readonly (readonly string[])[]

export const keepPosters = (selection: PosterSelection, shows: PosterShows): KeptPosters | null => {
  const names = (list: readonly number[]) => list.flatMap((index) => shows[index]?.[0] ?? [])
  const order = names(selection.order)
  return order.length ? { order, left: names(selection.left), all: Boolean(selection.all) } : null
}

/** Reads what the account answered. Anything that is not a choice of posters is none. */
export function keptPosters(value: unknown): KeptPosters | null {
  const kept = value as Partial<KeptPosters> | null
  const list = (items: unknown): items is string[] => Array.isArray(items) && items.every((item) => typeof item === 'string')
  return kept && typeof kept === 'object' && list(kept.order) && list(kept.left) ? { order: kept.order, left: kept.left, all: kept.all === true } : null
}

/**
 * A kept choice over the flyers there are today. A show the member no longer attended is in no flyer of theirs, so it drops out; a flyer
 * that is new since then waits at the end. Null, the automatic wall, when nothing of the choice is left.
 */
export function readKeptPosters(kept: KeptPosters | null, shows: PosterShows): PosterSelection | null {
  if (!kept) return null
  const places = (ids: readonly string[]) => [...new Set(ids.map((id) => shows.findIndex((own) => own.includes(id))).filter((index) => index >= 0))]
  const chosen = places(kept.order)
  const left = places(kept.left)
  if (!chosen.some((index) => !left.includes(index))) return null
  return { order: [...chosen, ...shows.map((_, index) => index).filter((index) => !chosen.includes(index))], left, all: kept.all }
}

/** Turns "show every flyer I kept" on or off. */
export const showAllPosters = (selection: PosterSelection, all: boolean): PosterSelection => ({ ...selection, all })

/** The flyers a wall of this size hangs, as pool positions: the first that fit (all of them with `all`), or the automatic choice. */
export function wallPositions(pool: readonly { year?: number }[], selection: PosterSelection | null, format: WallFormat, allTime: boolean): number[] {
  const cap = WALL_CAP[format]
  if (!selection) return automaticWall(pool, cap, allTime)
  return selection.all ? included(selection) : included(selection).slice(0, cap)
}

/** The pool in the member's priority order, left-out flyers removed. */
export function chosenPool<T>(pool: readonly T[], selection: PosterSelection): T[] {
  return included(selection).map((index) => pool[index])
}
