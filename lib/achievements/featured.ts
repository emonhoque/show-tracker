import { DEFINITIONS, TRACKS } from '@/lib/achievements/catalogue'
import type { ProfileEntry } from '@/lib/achievements/present'

/** How many achievements stand beside the member's name on their community profile. */
export const FEATURED = 3
/** The latest others shown under them on a community profile. */
export const RECENT = 6
/** Up to this many in all, everything is shown: a button that brings one or two more is not worth pressing. */
export const SHOWN_WHOLE = 11

const CATALOGUE_ORDER = new Map(Object.keys(DEFINITIONS).map((key, index) => [key, index]))
const TRACK_LENGTH = new Map(TRACKS.map((track) => [track.id, track.keys.length]))

const definitionOf = (entry: ProfileEntry) => (entry.secret ? undefined : DEFINITIONS[entry.artworkKey])
const order = (entry: ProfileEntry) => CATALOGUE_ORDER.get(entry.artworkKey) ?? Number.MAX_SAFE_INTEGER
const tierOf = (entry: ProfileEntry) => {
  const tier = definitionOf(entry)?.tier
  return tier ? { reach: tier.tier / (TRACK_LENGTH.get(tier.track) ?? tier.tier), step: tier.tier } : { reach: 0, step: 0 }
}

/**
 * The three achievements beside a member's name, and the rest. Each of the three says something different about the member, so it is
 * never simply their three highest numbers:
 *
 *   1. how far they have come   the milestone track they are furthest along (then the longer track);
 *   2. what they keep doing     the yearly achievement earned in the most years (then the latest year);
 *   3. something that happened  a one-time achievement, from a category not shown yet when there is one, the latest recorded first.
 *
 * A place nobody qualifies for goes to the next best of the others, a new category first. A secret achievement takes a place only when
 * nothing else is left. Ties follow the catalogue, so the same achievements always give the same three. Nothing here is a setting.
 */
export function featuredEntries(entries: readonly ProfileEntry[]): { featured: ProfileEntry[]; more: ProfileEntry[] } {
  const latest = (a: ProfileEntry, b: ProfileEntry) => Date.parse(b.recordedAt) - Date.parse(a.recordedAt) || order(a) - order(b) || a.id.localeCompare(b.id)
  const kind = (entry: ProfileEntry) => {
    const definition = definitionOf(entry)
    return !definition ? 'secret' : definition.tier ? 'milestone' : definition.scope === 'year' ? 'yearly' : 'once'
  }
  const milestones = entries.filter((entry) => kind(entry) === 'milestone')
    .sort((a, b) => tierOf(b).reach - tierOf(a).reach || tierOf(b).step - tierOf(a).step || order(a) - order(b))
  const yearly = entries.filter((entry) => kind(entry) === 'yearly')
    .sort((a, b) => b.years.length - a.years.length || (b.years[0] ?? 0) - (a.years[0] ?? 0) || order(a) - order(b))
  const once = entries.filter((entry) => kind(entry) === 'once').sort(latest)
  const secrets = entries.filter((entry) => kind(entry) === 'secret').sort(latest)

  const featured: ProfileEntry[] = []
  const take = (candidates: readonly ProfileEntry[]) => {
    const free = candidates.filter((entry) => !featured.includes(entry))
    const shown = new Set(featured.map((entry) => definitionOf(entry)?.category))
    const entry = free.find((candidate) => !shown.has(definitionOf(candidate)?.category)) ?? free[0]
    if (entry) featured.push(entry)
  }
  take(milestones)
  if (yearly[0]) featured.push(yearly[0])
  take(once)
  while (featured.length < Math.min(FEATURED, entries.length)) {
    const before = featured.length
    take([...milestones, ...yearly, ...once])
    if (featured.length === before) take(secrets)
  }
  return { featured, more: entries.filter((entry) => !featured.includes(entry)) }
}

/** What a community profile opens with: the featured three, the latest others and how many there are in all. The rest is read on request. */
export function profileBadges(entries: readonly ProfileEntry[]): { featured: ProfileEntry[]; more: ProfileEntry[]; total: number } {
  const { featured, more } = featuredEntries(entries)
  return { featured, more: entries.length > SHOWN_WHOLE ? more.slice(0, RECENT) : more, total: entries.length }
}
