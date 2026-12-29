import { ROUND_DEFAULT, type Comparison, type Outcome } from '@/lib/showdown/engine'

/*
 * What Showdown keeps between visits (FT-0394), one entry per category in member_preferences.showdown (MIG-151, the member's own
 * row: nobody else can read it). Answers are stored compactly as [first, second, "f" | "s" | "t"], the last ANSWER_LIMIT kept. Nothing here is
 * ever shown to another member or used to change anything else: the answers are private, and the suggestions are computed from them on
 * the member's own device each time.
 */

export const SHOWDOWN_CATEGORIES = ['concerts', 'sets', 'festivals'] as const
export type ShowdownCategory = (typeof SHOWDOWN_CATEGORIES)[number]

/** The answers kept per category; older ones give way. Enough for many rounds, small enough for one preferences row. */
export const ANSWER_LIMIT = 150
/** A key names one experience: `show:<id>`, `set:<show>:<entry>+<entry>` or `festival:<group>:<show>` (lib/showdown/items.ts). */
export const KEY_PATTERN = /^(show:[0-9a-f-]{36}|set:[0-9a-f-]{36}:[0-9a-f-]{36}([+][0-9a-f-]{36}){0,19}|festival:[0-9a-f-]{36}:[0-9a-f-]{36})$/
export const ROUND_MAX = 50

/** Which part of the history a round compares: all of it, or one year. */
export type ShowdownPool = 'all' | number

export interface CategoryState {
  answers: Comparison[]
  /** How many of the answers came before this round. */
  roundStart: number
  roundLength: number
  /** Varies the order of equal candidates between restarts. */
  seed: number
  pool: ShowdownPool
}

export type ShowdownState = Partial<Record<ShowdownCategory, CategoryState>>

const CODE: Record<Outcome, string> = { first: 'f', second: 's', tie: 't' }
const OUTCOME: Record<string, Outcome> = { f: 'first', s: 'second', t: 'tie' }

export const freshCategory = (seed = 0, pool: ShowdownPool = 'all'): CategoryState => ({ answers: [], roundStart: 0, roundLength: ROUND_DEFAULT, seed, pool })

const isPool = (value: unknown): value is ShowdownPool => value === 'all' || (Number.isInteger(value) && (value as number) >= 1900 && (value as number) <= 2999)

/** One category's stored value as state, or null when it cannot be read. Answers this version cannot read are dropped. */
export function readCategory(stored: unknown): CategoryState | null {
  if (!stored || typeof stored !== 'object') return null
  const value = stored as Record<string, unknown>
  const answers = (Array.isArray(value.a) ? value.a : []).flatMap((item): Comparison[] => {
    if (!Array.isArray(item) || item.length !== 3) return []
    const [first, second, code] = item
    return typeof first === 'string' && typeof second === 'string' && KEY_PATTERN.test(first) && KEY_PATTERN.test(second) && first !== second && OUTCOME[code as string]
      ? [{ first, second, outcome: OUTCOME[code as string] }] : []
  }).slice(-ANSWER_LIMIT)
  const roundLength = Number.isInteger(value.l) && (value.l as number) >= 1 && (value.l as number) <= ROUND_MAX ? value.l as number : ROUND_DEFAULT
  const roundStart = Number.isInteger(value.r) ? Math.min(Math.max(0, value.r as number), answers.length) : Math.max(0, answers.length - (answers.length % roundLength))
  return { answers, roundStart, roundLength, seed: Number.isInteger(value.s) ? value.s as number : 0, pool: isPool(value.p) ? value.p : 'all' }
}

export function readState(stored: unknown): ShowdownState {
  if (!stored || typeof stored !== 'object') return {}
  return Object.fromEntries(SHOWDOWN_CATEGORIES.flatMap((category) => {
    const state = readCategory((stored as Record<string, unknown>)[category])
    return state ? [[category, state]] : []
  }))
}

/** The stored form of one category: what the database keeps (public.set_my_showdown checks the same shape). */
export function storedCategory(state: CategoryState): { a: [string, string, string][]; r: number; l: number; s: number; p: ShowdownPool } {
  const answers = state.answers.slice(-ANSWER_LIMIT)
  const dropped = state.answers.length - answers.length
  return {
    a: answers.map((answer): [string, string, string] => [answer.first, answer.second, CODE[answer.outcome]]),
    r: Math.max(0, state.roundStart - dropped), l: Math.min(Math.max(1, state.roundLength), ROUND_MAX), s: state.seed | 0, p: state.pool,
  }
}

/** An answer added: the state after it, the oldest answer giving way at the limit. */
export function withAnswer(state: CategoryState, answer: Comparison): CategoryState {
  const answers = [...state.answers, answer]
  const dropped = Math.max(0, answers.length - ANSWER_LIMIT)
  return { ...state, answers: answers.slice(dropped), roundStart: Math.max(0, state.roundStart - dropped) }
}

/** The last answer taken back (an Undo), if there is one in this round. */
export function withoutLast(state: CategoryState): CategoryState {
  if (state.answers.length <= state.roundStart) return state
  return { ...state, answers: state.answers.slice(0, -1) }
}

/** Another round after this one: the answers stay, the count starts again. */
export const nextRound = (state: CategoryState, length = state.roundLength): CategoryState => ({ ...state, roundStart: state.answers.length, roundLength: length })

/** Starting again: every answer of the category is forgotten. */
export const restarted = (state: CategoryState): CategoryState => freshCategory((state.seed + 1) | 0, state.pool)
