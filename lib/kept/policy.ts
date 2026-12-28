/*
 * Which API answers may stay on the member's device, for how long, and what is taken out first (lib/kept/store.ts keeps them,
 * lib/page-answers.tsx shows them). Pure and tested: tests/offline/kept-policy.test.mjs.
 *
 * An ALLOWLIST by address. An address or a parameter not named here is never stored, so a new route stays off the device until
 * somebody decides otherwise. Never on the list:
 * - money (`/costs`, spending summaries, expense visibility), the merchandise list, administration, invitations, calendar
 *   credentials. An allowed answer can still carry the member's ticket status or the name of a merchandise item;
 * - notifications, search and anything typed into a search field;
 * - another member's own pages (`/api/members`);
 * - what must be right at this minute: Concert Day, Festival Mode, presales, checklists. Those come from the network, or from the
 *   offline copy (lib/offline), which says how old it is.
 *
 * Three separate clocks:
 * 1. How long an answer is KEPT: `keepMs` since it was last shown or read, and never longer than KEPT_MAX_AGE_MS since the server gave it.
 * 2. How often it is CHECKED: every time. A kept answer is only what a page shows while the same address is being read again.
 * 3. How long it can be READ without a renewed sign-in: not at all. It is shown only inside a page the server rendered for this member
 *    after checking the session; the offline page never reads it. The offline copy's own limit (lib/offline/snapshot.ts) is unchanged.
 */

const DAY_MS = 86_400_000
export const KEPT_MAX_AGE_MS = 30 * DAY_MS
/** Show pages and music change most and are many: a week since they were last looked at. History, places and artists: a month. */
const WEEK = 7 * DAY_MS
const MONTH = 30 * DAY_MS

export interface KeptPolicy { keepMs: number; group: KeptGroup }
export type KeptGroup = 'lists' | 'show' | 'series' | 'artist' | 'venue' | 'music' | 'badges' | 'goals' | 'bucket-list' | 'recap' | 'profile'

type Rule = [path: RegExp, group: KeptGroup, keepMs: number, parameters?: Record<string, RegExp>]

/** An id or a readable address (`bass-night-2027`): one plain path segment. */
const ID = '[A-Za-z0-9][A-Za-z0-9_-]{0,127}'
const NUMBER = /^\d{1,4}$/

const RULES: readonly Rule[] = [
  [/^\/api\/shows\/upcoming$/, 'lists', MONTH],
  // `rsvp` is the answer filter; `search` is not named, so a searched list is never kept.
  [/^\/api\/shows\/past$/, 'lists', MONTH, { page: NUMBER, limit: NUMBER, sort: /^(?:latest|soonest)$/, group: /^1$/, months: /^1$/, rsvp: /^[a-z_]{1,20}$/ }],
  // The member's own shows on their Profile: no expense is in it.
  [/^\/api\/my-shows$/, 'lists', MONTH, { year: /^(?:\d{4}|all)$/ }],
  [/^\/api\/shows\/month$/, 'lists', MONTH, { month: /^\d{4}-\d{2}$/ }],
  // The other addresses directly under /api/shows are for forms and lists of their own, not a show.
  [new RegExp(`^/api/shows/(?!(?:directory|recycling|similar)$)${ID}$`), 'show', WEEK],
  [new RegExp(`^/api/series/(?!directory$)${ID}$`), 'series', MONTH],
  [new RegExp(`^/api/artists/(?!(?:apple-music|directory|identities|identity-decisions|merge|search|spotify)$)${ID}$`), 'artist', MONTH],
  [new RegExp(`^/api/venues/(?!(?:directory|held-badges|merge|stamps|suggest-time-zone)$)${ID}$`), 'venue', MONTH, { view: /^page$/ }],
  [/^\/api\/releases$/, 'music', WEEK, { limit: NUMBER, page: NUMBER, days: NUMBER, weeks: NUMBER }],
  [/^\/api\/badges$/, 'badges', MONTH, { acknowledge: /^false$/ }],
  [/^\/api\/goals$/, 'goals', MONTH],
  [/^\/api\/bucket-list$/, 'bucket-list', MONTH],
  [/^\/api\/recap$/, 'recap', MONTH, { year: /^(?:\d{4}|all)$/ }],
  [/^\/api\/profile\/overview$/, 'profile', MONTH, { sections: /^1$/ }],
]

/** Whether the answer of this address may be kept on the device, and how long. Null: never. */
export function keptPolicy(url: string): KeptPolicy | null {
  if (!/^\/(?![/\\])/.test(url) || url.length > 300 || /[\s#\\]/.test(url)) return null
  const [path, query = '', more] = url.split('?')
  if (more !== undefined) return null
  const rule = RULES.find(([pattern]) => pattern.test(path))
  if (!rule) return null
  const [, group, keepMs, allowed = {}] = rule
  for (const [name, value] of new URLSearchParams(query)) if (!Object.hasOwn(allowed, name) || !allowed[name].test(value)) return null
  return { keepMs, group }
}

/**
 * Left out of what is stored, so the page shows nothing in their place until the network has answered:
 * - a show's private album link, which the offline copy leaves out as well;
 * - which badges are waiting to be revealed: shown from the device, a reveal the member has already seen would play again;
 * - the merchandise, spending, Journal and Studio lines of the Profile list.
 * Exact for compact JSON: a quote inside a text is escaped there, so the name and its value can only be a real field.
 */
const LEFT_OUT: ReadonlyArray<[RegExp, string]> = [
  [/"google_photos_url":"(?:[^"\\]|\\.)*"/g, '"google_photos_url":null'],
  [/"newIds":\[[^\]]+\]/g, '"newIds":[]'],
  [/"merch":\{[^{}]*\}/g, '"merch":null'],
  [/"spending":\{[^{}]*\}/g, '"spending":null'],
  [/"journal":\{[^{}]*\}/g, '"journal":null'],
  [/"studio":\{[^{}]*\}/g, '"studio":null'],
]
/** A second line behind the address: an answer that carries any of these is not stored at all, whatever its address. */
const NEVER = /"(?:amount(?:_minor)?|total_cents|total_spent|costs|currency|price|email|token|secret_key|password|barcode|order_number|confirmation_code)":/i

/** The text that may be stored for an answer, or null when it holds something that never may. The answers are compact JSON. */
export function keptText(text: string): string | null {
  if (NEVER.test(text)) return null
  return LEFT_OUT.reduce((kept, [field, without]) => kept.replace(field, without), text)
}
