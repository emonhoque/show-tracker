/*
 * Showdown's comparison engine (FT-0394): two experiences from a member's own history, "which would you rather relive?", and a few
 * suggested favorites from the answers. Pure, deterministic and small: no network, no clock, no randomness of its own (a seed is passed in).
 * The interface (components/showdown) and the storage (lib/showdown/state.ts) are separate.
 *
 * The method, chosen for personal histories of a handful to a few hundred experiences and a round of about ten answers:
 *
 *   Bradley-Terry strengths, fitted by the MM iteration (Hunter 2004), with a weak prior. Each item starts with two virtual even contests
 *   against a fixed reference (PRIOR_CONTESTS), so an item never wins or loses infinitely after one answer, and two items that were never compared directly
 *   still have comparable strengths. "Too close to call" is half a win to each side. The fit depends only on the set of answers, never
 *   on their order, so resuming later or answering on another device gives the same suggestions.
 *
 *   Considered and not chosen: Elo (depends on the order of answers and needs many of them to settle), Glicko and TrueSkill (heavier for
 *   no gain at this size, and still order dependent), a sorting tournament such as merge-sort insertion (exact, but one inconsistent or
 *   "too close" answer breaks it, and it needs n log n answers before it says anything). All of them run locally; none needs a service.
 *
 * Which pair comes next is adaptive and avoids repeats. Two items that did well in the same number of answers meet first, so a round of ten
 * says something about a few favorites even when the history is long; otherwise the first item is the one compared least (then the strongest,
 * then the seed), the second the closest in strength among those it has not met. A pair already answered comes back only when every pair of
 * that item has.
 *
 * Suggestions are a short list from the strengths, and only of items with enough answers behind them. They are suggestions, never a ranking:
 * nothing here writes anything anywhere, and a Hall of Fame is never filled or reordered from them: the member adds one or not.
 */

export type Outcome = 'first' | 'second' | 'tie'

/** One answer: `first` and `second` are item keys in the order they were shown. */
export interface Comparison { first: string; second: string; outcome: Outcome }

/** The default length of a round. A member can always go on for another. */
export const ROUND_DEFAULT = 10
/** How many suggestions a finished round offers. */
export const SUGGESTION_COUNT = 3
/** Answers an item needs before it can be suggested. */
export const SUGGESTION_MIN_ANSWERS = 2

/** Virtual even contests each item has against a reference of strength 1: enough that one answer is a lean, not a verdict. */
export const PRIOR_CONTESTS = 2

/** The same unordered pair, whichever was shown first. */
export const pairKey = (a: string, b: string) => (a < b ? `${a}|${b}` : `${b}|${a}`)

export interface Standing {
  key: string
  /** Bradley-Terry strength; 1 is the reference. Only meaningful relative to the others. */
  strength: number
  wins: number
  losses: number
  ties: number
  /** Answers the item took part in. */
  answers: number
}

/** The answers about known items only (an item can leave a member's history: those answers are ignored, never guessed at). */
const relevant = (items: ReadonlySet<string>, comparisons: readonly Comparison[]) =>
  comparisons.filter((comparison) => comparison.first !== comparison.second && items.has(comparison.first) && items.has(comparison.second))

/**
 * The strength of every item from the answers, by the MM iteration for Bradley-Terry with ties counted as half a win each and PRIOR_CONTESTS
 * virtual even contests per item against a reference of strength 1. Deterministic; at most `iterations` rounds, stopping when nothing moves.
 */
export function standings(itemKeys: readonly string[], comparisons: readonly Comparison[], iterations = 200): Map<string, Standing> {
  const items = [...new Set(itemKeys)]
  const known = new Set(items)
  const answers = relevant(known, comparisons)
  const table = new Map<string, Standing>(items.map((key) => [key, { key, strength: 1, wins: 0, losses: 0, ties: 0, answers: 0 }]))
  // Wins (with half for a tie, and half from the virtual contest) and the number of contests per pair.
  const won = new Map<string, number>(items.map((key) => [key, PRIOR_CONTESTS / 2]))
  const met = new Map<string, Map<string, number>>(items.map((key) => [key, new Map()]))
  const meet = (a: string, b: string) => { met.get(a)!.set(b, (met.get(a)!.get(b) ?? 0) + 1); met.get(b)!.set(a, (met.get(b)!.get(a) ?? 0) + 1) }
  for (const { first, second, outcome } of answers) {
    const a = table.get(first)!, b = table.get(second)!
    a.answers++; b.answers++
    meet(first, second)
    if (outcome === 'tie') { a.ties++; b.ties++; won.set(first, won.get(first)! + 0.5); won.set(second, won.get(second)! + 0.5) }
    else {
      const [winner, loser] = outcome === 'first' ? [a, b] : [b, a]
      winner.wins++; loser.losses++
      won.set(winner.key, won.get(winner.key)! + 1)
    }
  }
  let strength = new Map(items.map((key) => [key, 1]))
  for (let round = 0; round < iterations; round++) {
    const next = new Map<string, number>()
    let moved = 0
    for (const key of items) {
      const mine = strength.get(key)!
      // The virtual contests against the reference (strength 1).
      let denominator = PRIOR_CONTESTS / (mine + 1)
      for (const [other, times] of met.get(key)!) denominator += times / (mine + strength.get(other)!)
      const value = won.get(key)! / denominator
      next.set(key, value)
      moved = Math.max(moved, Math.abs(value - mine) / mine)
    }
    strength = next
    if (moved < 1e-9) break
  }
  for (const key of items) table.get(key)!.strength = strength.get(key)!
  return table
}

/** A seeded number in [0, 1) for one key: the same seed and key always give the same number (FNV-1a, then an integer hash). */
function seeded(seed: number, key: string): number {
  let hash = 2166136261 ^ seed
  for (let i = 0; i < key.length; i++) hash = Math.imul(hash ^ key.charCodeAt(i), 16777619)
  hash = Math.imul(hash ^ (hash >>> 15), 2246822507)
  hash = Math.imul(hash ^ (hash >>> 13), 3266489909)
  return ((hash ^ (hash >>> 16)) >>> 0) / 4294967296
}

/**
 * The next pair to show, or null when there are fewer than two items. Two items with the same number of answers, each more often chosen than
 * not, that have not met: the most answered such pair. Otherwise the first item is the one with the fewest answers (then the strongest, then by
 * the seed); its opponent is the closest in strength among the items it has not met, preferring the less answered. When it has met
 * every one, the pair answered longest ago comes back. Which of the two is shown first alternates by the seed.
 */
export function nextPair(itemKeys: readonly string[], comparisons: readonly Comparison[], seed = 0): [string, string] | null {
  const items = [...new Set(itemKeys)]
  if (items.length < 2) return null
  const table = standings(items, comparisons)
  const answers = relevant(new Set(items), comparisons)
  const lastMet = new Map<string, number>()
  answers.forEach((comparison, index) => lastMet.set(pairKey(comparison.first, comparison.second), index))
  // The pair just answered never comes straight back.
  const last = answers.at(-1)
  const justShown = last ? pairKey(last.first, last.second) : null
  const order = (a: string, b: string) => {
    const x = table.get(a)!, y = table.get(b)!
    return x.answers - y.answers || y.strength - x.strength || seeded(seed, a) - seeded(seed, b) || a.localeCompare(b)
  }
  const shown = (first: string, second: string): [string, string] => (seeded(seed, pairKey(first, second)) < 0.5 ? [first, second] : [second, first])
  const doingWell = items.filter((key) => { const { wins, ties, losses } = table.get(key)!; return wins + ties > losses })
    .sort((a, b) => table.get(b)!.answers - table.get(a)!.answers || order(a, b))
  for (const [index, first] of doingWell.entries()) {
    const second = doingWell.slice(index + 1).find((other) => table.get(other)!.answers === table.get(first)!.answers && !lastMet.has(pairKey(first, other)))
    if (second) return shown(first, second)
  }
  const ranked = [...items].sort(order)
  // With only one pair left to show, it comes back even straight after it was answered.
  const onlyPair = items.length === 2
  for (const first of ranked) {
    const others = items.filter((other) => other !== first && (onlyPair || pairKey(first, other) !== justShown))
    if (others.length === 0) continue
    const unmet = others.filter((other) => !lastMet.has(pairKey(first, other)))
    const pool = unmet.length > 0 ? unmet : others
    const mine = Math.log(table.get(first)!.strength)
    const score = (other: string) => {
      const them = table.get(other)!
      // Close in strength first; then the less answered; then the seed, so equal candidates are not always taken in list order.
      return Math.abs(Math.log(them.strength) - mine) + them.answers * 0.05 + seeded(seed + 1, `${first}|${other}`) * 0.01
        + (unmet.length > 0 ? 0 : (lastMet.get(pairKey(first, other)) ?? 0) * 1e-6)
    }
    const second = [...pool].sort((a, b) => score(a) - score(b) || a.localeCompare(b))[0]
    return shown(first, second)
  }
  return null
}

export interface Suggestion extends Standing { /** 1 for the first suggestion. Display order only, never a ranking. */ place: number }

/**
 * Up to `count` suggested favorites: the strongest items with at least `minAnswers` answers and at least one answer in their favour (a win
 * or a tie). Empty until there is enough to go on.
 */
export function suggestions(itemKeys: readonly string[], comparisons: readonly Comparison[], count = SUGGESTION_COUNT, minAnswers = SUGGESTION_MIN_ANSWERS): Suggestion[] {
  return [...standings(itemKeys, comparisons).values()]
    .filter((entry) => entry.answers >= minAnswers && entry.wins + entry.ties > 0)
    .sort((a, b) => b.strength - a.strength || b.wins - a.wins || a.key.localeCompare(b.key))
    .slice(0, count)
    .map((entry, index) => ({ ...entry, place: index + 1 }))
}

export interface Round {
  /** Answers given in this round. */
  answered: number
  /** The round's length: ROUND_DEFAULT unless the member went on. */
  length: number
}

/** Where a round stands after `total` answers, when it started after `start` answers and is `length` long. */
export function roundOf(total: number, start: number, length = ROUND_DEFAULT): Round & { done: boolean } {
  const answered = Math.max(0, total - start)
  return { answered, length, done: answered >= length }
}
