// Recap artwork (FT-0210): which of the member's own flyers a Poster Wall hangs. The wall takes the first flyers of a
// priority list that fit its size. Untouched, that list is the automatic choice (an even spread, year-balanced for
// All time); once the member reorders or leaves flyers out, the list is theirs. Nothing here is stored: the choice
// lives in the open export dialog only, like every other export choice.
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

/** Moves one flyer a place earlier (-1) or later (1) in the priority list. */
export function movePoster(selection: PosterSelection, index: number, by: -1 | 1): PosterSelection {
  const at = selection.order.indexOf(index)
  const to = at + by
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
