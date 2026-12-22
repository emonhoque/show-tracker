// ---------------------------------------------------------------------------
// The Badges page's cabinet (FT-0186): which drawers there are, what lies in them for a search and a filter, where one
// award belongs, and in which order new awards are revealed. Pure presentation over lib/achievements/present.ts: it
// counts and measures nothing itself.
// ---------------------------------------------------------------------------

import { CATEGORY_RIM, SECRET } from '@/lib/achievements/artwork'
import { CATEGORY_LABELS, CATEGORY_ORDER, type AchievementCategory } from '@/lib/achievements/catalogue'
import { awardsByYear, type Award, type ConceptView, type TierView } from '@/lib/achievements/present'

export type StatusFilter = 'all' | 'earned' | 'locked'
export type DrawerKind = AchievementCategory | 'secret'

export const drawerLabel = (kind: DrawerKind) => (kind === 'secret' ? 'Secrets' : CATEGORY_LABELS[kind])

/** What a drawer is lined with: the colours its category's medals already have, as custom properties. */
export function drawerTones(kind: DrawerKind): Record<'--rim' | '--deep' | '--lit', string> {
  const rim = kind === 'secret' ? { rim: '#3c3a46', rimDeep: '#141318', rimLight: SECRET.earnedRimLight } : CATEGORY_RIM[kind]
  return { '--rim': rim.rim, '--deep': rim.rimDeep, '--lit': rim.rimLight }
}

const fold = (text: string) => text.normalize('NFKD').replace(/\p{M}/gu, '').toLocaleLowerCase('en-US')

/** One milestone track in a drawer, with the tiers the filter leaves. */
export interface TrackRow { concept: ConceptView; tiers: TierView[] }

export interface Drawer {
  kind: AchievementCategory
  tracks: TrackRow[]
  singles: ConceptView[]
  /** Places filled and places there are, whatever the search and filter: every tier is a place, every other achievement one. */
  filled: number
  places: number
  /** Earned medals shown on the closed front, a track by its highest tier. */
  front: ConceptView[]
}

const filledIn = (concept: ConceptView) => (concept.tiers ? concept.tiers.filter((tier) => tier.award).length : concept.earned ? 1 : 0)
const placesIn = (concept: ConceptView) => concept.tiers?.length ?? 1
const sum = (concepts: readonly ConceptView[], count: (concept: ConceptView) => number) => concepts.reduce((total, concept) => total + count(concept), 0)

/** The tally beside each filter: places, as the drawers count them. */
export function placeCounts(concepts: readonly ConceptView[]) {
  const all = sum(concepts, placesIn), earned = sum(concepts, filledIn)
  return { all, earned, locked: all - earned }
}

/** The drawers by category, without the ones a search or filter empties. A search finds a track by any of its tiers' names. */
export function cabinetDrawers(concepts: readonly ConceptView[], query: string, status: StatusFilter): Drawer[] {
  const needle = fold(query.trim())
  const wanted = (earned: boolean) => status === 'all' || (status === 'earned') === earned
  return CATEGORY_ORDER.flatMap((kind): Drawer[] => {
    const own = concepts.filter((concept) => concept.category === kind)
    const found = own.filter((concept) => !needle || [concept.name, ...(concept.tiers ?? []).map((tier) => tier.name)].some((name) => fold(name).includes(needle)))
    const tracks = found.filter((concept) => concept.tiers)
      .map((concept) => ({ concept, tiers: concept.tiers!.filter((tier) => wanted(!!tier.award)) })).filter((row) => row.tiers.length)
    const singles = found.filter((concept) => !concept.tiers && wanted(concept.earned))
    if (!tracks.length && !singles.length) return []
    return [{ kind, tracks, singles, filled: sum(own, filledIn), places: sum(own, placesIn), front: own.filter((concept) => concept.earned) }]
  })
}

/** Every earned secret with its editions, newest first, by name. */
export function secretGroups(awards: readonly Award[], query = ''): Award[][] {
  const needle = fold(query.trim())
  const byKey = new Map<string, Award[]>()
  for (const award of awards) if (award.secret && (!needle || fold(award.name).includes(needle))) byKey.set(award.key, [...(byKey.get(award.key) ?? []), award])
  return [...byKey.values()]
    .map((editions) => editions.sort((a, b) => (b.scopeYear ?? 0) - (a.scopeYear ?? 0)))
    .sort((a, b) => a[0].name.localeCompare(b[0].name))
}

/** The year drawers (FT-0199), found by achievement name. */
export function yearDrawers(awards: readonly Award[], query: string) {
  const needle = fold(query.trim())
  return awardsByYear(awards.filter((award) => !needle || fold(award.name).includes(needle)))
}

/** A year has no category, so its drawer takes a colour that stays the same for that year. */
export const yearKind = (year: number | null): AchievementCategory => CATEGORY_ORDER[(year ?? 0) % CATEGORY_ORDER.length]

export const drawerOf = (award: Pick<Award, 'secret' | 'category'>): DrawerKind => (award.secret ? 'secret' : award.category as AchievementCategory)

/** The place of an award among the drawers by category: its tier, its achievement or its secret. */
export const placeOf = (award: Pick<Award, 'secret' | 'key' | 'tier' | 'concept'>): string =>
  award.secret ? award.key : award.tier ? `${award.concept}:${award.key}` : award.concept ?? award.key

/**
 * The awards still to be revealed, in the order they happened, a track's tiers rising. The one the member asked for (a
 * notification names it by key) comes first.
 */
export function revealOrder(awards: readonly Award[], ids: readonly string[], first: string | null = null): Award[] {
  const waiting = new Set(ids)
  const day = (award: Award) => award.achievedOn ?? award.recordedAt.slice(0, 10)
  return awards.filter((award) => waiting.has(award.id)).sort((a, b) =>
    Number(b.key === first) - Number(a.key === first) || day(a).localeCompare(day(b)) ||
    (a.tier?.tier ?? 0) - (b.tier?.tier ?? 0) || a.name.localeCompare(b.name))
}
