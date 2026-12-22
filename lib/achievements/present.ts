// ---------------------------------------------------------------------------
// Achievement presentation (MAINT-12 implementation design §6, §8, §10): stored awards → visible awards, concepts,
// tracks, editions, totals, recent lists, the Recap year and notifications. Pure; used by the Badges page, Home,
// community profiles, Recap and the unlock notification, so every surface counts the same way.
// ---------------------------------------------------------------------------

import {
  CATEGORY_ORDER, CONCEPTS, DEFINITIONS, TRACKS, progressText, secretDisplay,
  type AchievementCategory, type AchievementDefinition, type AchievementScope, type ConceptDefinition, type ProgressKind, type TrackTier,
} from '@/lib/achievements/catalogue'
import type { Evidence, ProgressFigures } from '@/lib/achievements/rules'
import { isRegistryVisible } from '@/lib/achievements/visibility'
import type { SecretArtwork } from '@/lib/achievements/image'

/** A stored award row as the owner reads it (user_badges) or the community projection returns it (member_badges). */
export interface AwardRow {
  badge_key: string
  scope_year: number | null
  unlocked_at: string
  metadata?: Record<string, unknown> | null
  /** Community projection only: set for an earned secret achievement. */
  secret_kind?: 'artist' | 'merch' | null
  secret_name?: string | null
  secret_description?: string | null
  secret_image_url?: string | null
  secret_artwork?: SecretArtwork
}

/** Display fields of an earned secret achievement, from its definition (owner) or the projection (community). */
export interface SecretInfo extends SecretArtwork {
  name: string
  description: string
  /** Owner only: the definition's scope. A row of the wrong scope is not shown, as in the community projection. */
  scope?: AchievementScope
}

export interface Award {
  /** `key|year`, unique per member. */
  id: string
  key: string
  scopeYear: number | null
  /** `unlocked_at`: when the system recorded the award. */
  recordedAt: string
  /** Eastern date of the accomplishment, recorded with new awards only. */
  achievedOn: string | null
  evidence: Evidence | null
  origin: string | null
  /** Lineage for registry awards, the key for secrets. */
  lineage: string
  /** Concept card; null for secrets. */
  concept: string | null
  name: string
  description: string
  category: AchievementCategory | 'secret'
  scope: AchievementScope
  tier: TrackTier | null
  /** The stored key has a current successor in the catalogue. */
  superseded: boolean
  secret: SecretInfo | null
}

const DATE = /^\d{4}-\d{2}-\d{2}$/
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** Version 1 award metadata, read defensively: anything malformed is treated as absent, never invented. */
export function readMetadata(metadata: Record<string, unknown> | null | undefined) {
  if (!metadata || metadata.v !== 1) return { achievedOn: null, evidence: null, origin: null, versioned: false }
  const achievedOn = typeof metadata.achievedOn === 'string' && DATE.test(metadata.achievedOn) ? metadata.achievedOn : null
  const raw = metadata.evidence && typeof metadata.evidence === 'object' ? metadata.evidence as Record<string, unknown> : {}
  const ids = (value: unknown) => (Array.isArray(value) ? value.filter((id): id is string => typeof id === 'string' && UUID.test(id)).slice(0, 10) : [])
  const one = (value: unknown) => (typeof value === 'string' && UUID.test(value) ? value : undefined)
  const evidence: Evidence = {}
  if (ids(raw.shows).length) evidence.shows = ids(raw.shows)
  if (ids(raw.merch).length) evidence.merch = ids(raw.merch)
  if (one(raw.artist)) evidence.artist = one(raw.artist)
  if (one(raw.venue)) evidence.venue = one(raw.venue)
  if (one(raw.group)) evidence.group = one(raw.group)
  return {
    achievedOn,
    evidence: Object.keys(evidence).length ? evidence : null,
    origin: typeof metadata.origin === 'string' ? metadata.origin : null,
    versioned: true,
  }
}

/**
 * Stored rows → visible awards. Retired, financial and unknown keys are dropped; a secret row needs its display fields
 * (`secrets` by key, or the projection's own columns), otherwise it is dropped too. Two versions of one concept edition
 * appear once (the earliest recorded).
 */
export function toAwards(rows: readonly AwardRow[], secrets: ReadonlyMap<string, SecretInfo> = new Map()): Award[] {
  const byEdition = new Map<string, Award>()
  for (const row of rows) {
    const meta = readMetadata(row.metadata)
    const definition: AchievementDefinition | undefined = DEFINITIONS[row.badge_key]
    let award: Award | null = null
    if (definition && isRegistryVisible(row.badge_key)) {
      const active = definition.status === 'superseded' ? DEFINITIONS[definition.supersededBy!] : definition
      award = {
        id: `${row.badge_key}|${row.scope_year ?? ''}`, key: row.badge_key, scopeYear: row.scope_year, recordedAt: row.unlocked_at,
        achievedOn: meta.achievedOn, evidence: meta.evidence, origin: meta.origin,
        lineage: definition.lineage, concept: definition.concept,
        name: active.name, description: active.description, category: definition.category, scope: definition.scope,
        tier: definition.tier ?? null, superseded: definition.status === 'superseded', secret: null,
      }
    } else if (row.badge_key.startsWith('secret_')) {
      const projected = (row.secret_kind === 'artist' || row.secret_kind === 'merch') && row.secret_name
        ? { kind: row.secret_kind, legacyUrl: row.secret_image_url, ...row.secret_artwork,
            ...secretDisplay(row.secret_kind, row.secret_name, row.secret_description ?? '') }
        : null
      const own = secrets.get(row.badge_key)
      const recordedImage = typeof row.metadata?.image_url === 'string' ? row.metadata.image_url : null
      const secret = own
        ? (own.scope ?? 'lifetime') === (row.scope_year === null ? 'lifetime' : 'year')
          ? { ...own, legacyUrl: recordedImage === own.customUrl ? null : recordedImage }
          : null
        : projected
      if (secret) {
        award = {
          id: `${row.badge_key}|${row.scope_year ?? ''}`, key: row.badge_key, scopeYear: row.scope_year, recordedAt: row.unlocked_at,
          achievedOn: meta.achievedOn, evidence: meta.evidence, origin: meta.origin,
          lineage: row.badge_key, concept: null, name: secret.name, description: secret.description,
          category: 'secret', scope: row.scope_year === null ? 'lifetime' : 'year', tier: null, superseded: false, secret,
        }
      }
    }
    if (!award) continue
    const edition = `${award.lineage}|${award.scopeYear ?? ''}`
    const existing = byEdition.get(edition)
    if (!existing || Date.parse(award.recordedAt) < Date.parse(existing.recordedAt)) byEdition.set(edition, award)
  }
  return [...byEdition.values()]
}

const TRACK_LENGTH = new Map(TRACKS.map((track) => [track.id, track.keys.length]))

/** Higher tiers first; a track's top tier outranks everything else. Used to order notifications and story medals. */
export function prestige(award: Pick<Award, 'tier' | 'secret'>): number {
  if (award.tier) return 1 + (award.tier.tier / (TRACK_LENGTH.get(award.tier.track) ?? award.tier.tier)) * 3
  return award.secret ? 2.5 : 1.5
}

const newestFirst = (a: Award, b: Award) =>
  Date.parse(b.recordedAt) - Date.parse(a.recordedAt) || prestige(b) - prestige(a) || a.id.localeCompare(b.id)

/** Within one track only the highest tier stays, so a batch of tiers appears once (§4, §8). */
export function highestPerTrack(awards: readonly Award[]): Award[] {
  const best = new Map<string, Award>()
  for (const award of awards) {
    if (!award.tier) continue
    const current = best.get(award.tier.track)
    if (!current || award.tier.tier > current.tier!.tier) best.set(award.tier.track, award)
  }
  return awards.filter((award) => !award.tier || best.get(award.tier.track) === award)
}

/** The most recently recorded awards; tiers recorded together show only the highest of their track. */
export function recentAwards(awards: readonly Award[], limit: number): Award[] {
  const result: Award[] = []
  const tracks = new Set<string>()
  for (const award of [...awards].sort(newestFirst)) {
    if (award.tier) {
      if (tracks.has(award.tier.track)) continue
      tracks.add(award.tier.track)
    }
    result.push(award)
    if (result.length === limit) break
  }
  return result
}

export interface CollectionTotals {
  /** Concepts with at least one held edition. */
  discovered: number
  conceptTotal: number
  /** Distinct held editions: regular tiers and yearly editions, plus earned secret editions. */
  awards: number
  tiers: number
  tierTotal: number
  secretsDiscovered: number
}

export const CONCEPT_TOTAL = CONCEPTS.length
export const TIER_TOTAL = TRACKS.reduce((sum, track) => sum + track.keys.length, 0)

/**
 * Show Tracker Expert cannot be earned while no guide is published (WS-Q, Q-13), so until one is, it is left out of the collection and its
 * total. An award the member already holds is never hidden: this only ever hides a locked entry.
 */
export function hiddenConcepts(awards: readonly Award[], noGuidePublished: boolean): ReadonlySet<string> {
  const expert = DEFINITIONS.show_tracker_expert?.concept
  if (!noGuidePublished || !expert || awards.some((award) => award.concept === expert)) return new Set()
  return new Set([expert])
}

export function collectionTotals(awards: readonly Award[], noGuidePublished = false): CollectionTotals {
  const regular = awards.filter((award) => !award.secret)
  return {
    discovered: new Set(regular.map((award) => award.concept)).size,
    conceptTotal: CONCEPT_TOTAL - hiddenConcepts(awards, noGuidePublished).size,
    awards: awards.length,
    tiers: new Set(regular.filter((award) => award.tier).map((award) => award.lineage)).size,
    tierTotal: TIER_TOTAL,
    secretsDiscovered: new Set(awards.filter((award) => award.secret).map((award) => award.key)).size,
  }
}

/** Eastern year of the accomplishment: the edition year, else the recorded achievement date; null when unknown. */
export function achievementYear(award: Pick<Award, 'scopeYear' | 'achievedOn'>): number | null {
  if (award.scopeYear !== null) return award.scopeYear
  return award.achievedOn ? Number(award.achievedOn.slice(0, 4)) : null
}

/** Home's year figure: awards achieved in `year` (yearly editions by edition year, lifetime awards by achievement date). */
export const countAchievedIn = (awards: readonly Award[], year: number) => awards.filter((award) => achievementYear(award) === year).length

export const awardsAchievedIn = (awards: readonly Award[], year: number) =>
  awards.filter((award) => achievementYear(award) === year)

/**
 * What one year counts as earned, on the Recap page, in the Badges year drawer and in the story (DR-462): that year's
 * editions, lifetime awards with a recorded achievement date in it, and the year's earned secrets, with only the highest
 * tier of each track. Never a lifetime award by its recorded year. The awards keep their order.
 */
export const yearAwards = (awards: readonly Award[], year: number): Award[] => highestPerTrack(awardsAchievedIn(awards, year))

/** The year's awards as the Recap page lays them: the most prestigious first. */
export function recapAwards(awards: readonly Award[], year: number): Award[] {
  return yearAwards(awards, year)
    .sort((a, b) => prestige(b) - prestige(a) || (a.achievedOn ?? '').localeCompare(b.achievedOn ?? '') || a.name.localeCompare(b.name))
}

/**
 * FT-0199: every earned award under the year it was achieved, newest year first. The year is `achievementYear` (the edition
 * year, else the achievement date), never the recorded date; awards with no known date come last under `year: null`. Within a
 * year only the highest tier of a track is listed, then the most prestigious first.
 */
export function awardsByYear(awards: readonly Award[]): { year: number | null; awards: Award[] }[] {
  const byYear = new Map<number | null, Award[]>()
  for (const award of awards) {
    const year = achievementYear(award)
    byYear.set(year, [...(byYear.get(year) ?? []), award])
  }
  const order = (a: number | null, b: number | null) => (a === null ? 1 : b === null ? -1 : b - a)
  return [...byYear.entries()].sort(([a], [b]) => order(a, b)).map(([year, group]) => ({
    year,
    awards: highestPerTrack(group)
      .sort((a, b) => prestige(b) - prestige(a) || (a.achievedOn ?? '').localeCompare(b.achievedOn ?? '') || a.name.localeCompare(b.name)),
  }))
}

/** Short accomplishment text: "250 shows", "2026", or the description. */
export function accomplishment(award: Award): string {
  if (award.tier) {
    const track = TRACKS.find((t) => t.id === award.tier!.track)!
    return `${award.tier.threshold.toLocaleString('en-US')} ${award.tier.threshold === 1 ? track.unitOne : track.unit}`
  }
  return award.scopeYear !== null ? `${award.description} · ${award.scopeYear}` : award.description
}

// ---- Concept cards (Badges page) ----------------------------------------------------------------------------------

export interface ProgressView { current: number; threshold: number; text: string }

export interface TierView {
  key: string
  name: string
  threshold: number
  requirement: string
  award: Award | null
  /**
   * The member's count against this tier, for every unearned tier (the detail lists each threshold with the count). The
   * first of them is the next tier: the one the cabinet's ring and Nearly there show.
   */
  progress: ProgressView | null
}

export interface ConceptView {
  id: string
  name: string
  category: AchievementCategory
  scope: AchievementScope
  kind: 'track' | 'standalone'
  earned: boolean
  /** Key whose artwork represents the card: the highest earned tier, else the first tier or the active key. */
  artworkKey: string
  description: string
  requirement: string
  /** Text for the card, e.g. "Highest tier: Century · 100 shows". */
  status: string
  tiers: TierView[] | null
  /** Held editions, newest first (yearly: one per year; lifetime standalone: one). */
  editions: Award[]
  progress: ProgressView | null
  earnedThisYear: boolean
}

type Figure = (f: ProgressFigures) => number
const TRACK_FIGURES: Record<string, Figure> = {
  show_attendance: (f) => f.shows, artist_discovery: (f) => f.artists, venue_exploration: (f) => f.venues,
  new_territory: (f) => f.cities, around_the_world: (f) => f.countries, co_attendance: (f) => f.bestPair, merch_collection: (f) => f.merchItems,
  signed_collection: (f) => f.signedItems, artist_collection: (f) => f.merchArtists,
}
const STANDALONE_FIGURES: Record<string, { figure: Figure; threshold: number; unit: string }> = {
  artist_devotee: { figure: (f) => f.bestArtist, threshold: 5, unit: 'shows with one artist' },
  the_crew: { figure: (f) => f.crew, threshold: 5, unit: 'members' },
  yearly_warrior: { figure: (f) => f.year.shows, threshold: 12, unit: 'shows this year' },
  artist_fan: { figure: (f) => f.year.bestArtist, threshold: 3, unit: 'shows with one artist this year' },
  headliner_collector: { figure: (f) => f.year.headliners, threshold: 10, unit: 'headliners this year' },
  local_champion: { figure: (f) => f.year.localShows, threshold: 10, unit: 'shows with a local act this year' },
  venue_regular: { figure: (f) => f.year.bestVenue, threshold: 5, unit: 'shows at one venue this year' },
  city_hopper: { figure: (f) => f.year.cities, threshold: 3, unit: 'cities this year' },
  home_turf: { figure: (f) => f.year.bestCity, threshold: 10, unit: 'shows in one city this year' },
  weekend_warrior: { figure: (f) => f.year.weekendShows, threshold: 5, unit: 'weekend shows this year' },
  twelve_months: { figure: (f) => f.year.months, threshold: 12, unit: 'months this year' },
  social_butterfly: { figure: (f) => f.year.members, threshold: 6, unit: 'members this year' },
  // Streaks count the best run that ends this year (it may begin in December): the figure the rules award on.
  monthly_streak_3: { figure: (f) => f.year.monthRun, threshold: 3, unit: 'months in a row this year' },
  marathon: { figure: (f) => f.year.dateRun, threshold: 3, unit: 'nights in a row this year' },
  three_in_a_week_v2: { figure: (f) => f.year.weekShows, threshold: 3, unit: 'shows within a week this year' },
}

const progressKind = (key: string): ProgressKind => DEFINITIONS[key]?.progress ?? 'none'

export function conceptViews(awards: readonly Award[], figures: ProgressFigures | null, noGuidePublished = false): ConceptView[] {
  const regular = awards.filter((award) => !award.secret)
  const currentYear = figures?.year.year ?? null
  const hidden = hiddenConcepts(awards, noGuidePublished)
  return CONCEPTS.filter((concept) => !hidden.has(concept.id)).map((concept: ConceptDefinition): ConceptView => {
    const held = regular.filter((award) => award.concept === concept.id).sort(newestFirst)
    if (concept.kind === 'track') {
      const track = concept.track!
      const tiers = track.keys.map((key): TierView => {
        const definition = DEFINITIONS[key]
        const award = held.find((a) => a.key === key) ?? null
        let progress: ProgressView | null = null
        if (!award && figures) {
          const current = TRACK_FIGURES[track.id](figures)
          progress = { current, threshold: definition.tier!.threshold, text: progressText(current, definition.tier!.threshold, track.unit) }
        }
        return { key, name: definition.name, threshold: definition.tier!.threshold, requirement: definition.requirement, award, progress }
      })
      const highest = [...tiers].reverse().find((t) => t.award)
      const first = DEFINITIONS[track.keys[0]]
      return {
        id: concept.id, name: concept.name, category: concept.category, scope: 'lifetime', kind: 'track',
        earned: !!highest, artworkKey: highest?.key ?? track.keys[0],
        description: highest ? DEFINITIONS[highest.key].description : first.description,
        requirement: (tiers.find((t) => !t.award) ?? tiers[tiers.length - 1]).requirement,
        status: highest
          ? `Highest tier: ${highest.name} · ${highest.threshold.toLocaleString('en-US')} ${highest.threshold === 1 ? track.unitOne : track.unit}`
          : `Locked · first tier at ${first.tier!.threshold.toLocaleString('en-US')} ${first.tier!.threshold === 1 ? track.unitOne : track.unit}`,
        tiers, editions: held, progress: tiers.find((t) => t.progress)?.progress ?? null, earnedThisYear: false,
      }
    }
    const key = concept.keys[0]
    const definition = DEFINITIONS[key]
    const earnedThisYear = definition.scope === 'year' && currentYear !== null && held.some((award) => award.scopeYear === currentYear)
    let progress: ProgressView | null = null
    const measure = STANDALONE_FIGURES[key]
    const kind = progressKind(key)
    if (figures && measure && kind !== 'none' && !earnedThisYear && !(definition.scope === 'lifetime' && held.length > 0)) {
      const current = measure.figure(figures)
      progress = { current, threshold: measure.threshold, text: progressText(current, measure.threshold, measure.unit) }
    }
    const years = held.filter((award) => award.scopeYear !== null).length
    return {
      id: concept.id, name: definition.name, category: definition.category, scope: definition.scope, kind: 'standalone',
      earned: held.length > 0, artworkKey: key, description: definition.description, requirement: definition.requirement,
      status: held.length === 0 ? 'Locked'
        : definition.scope === 'year' ? (earnedThisYear ? 'Earned this year' : `Earned in ${years} ${years === 1 ? 'year' : 'years'}`)
        : 'Earned',
      tiers: null, editions: held, progress, earnedThisYear,
    }
  }).sort((a, b) => CATEGORY_ORDER.indexOf(a.category) - CATEGORY_ORDER.indexOf(b.category))
}

/** An achievement the member has started and has not yet earned: what to aim for next (Badges page, "Nearly there"). */
export interface NextUpItem {
  concept: ConceptView
  /** The tier for a milestone track, the achievement itself otherwise. */
  name: string
  /** The track it belongs to, for a tier. */
  trackName: string | null
  /** The medal of that tier or achievement. */
  artworkKey: string
  progress: ProgressView
}

/**
 * The achievements nearest to being earned: those with a measurable, started and unfinished progress, the most complete
 * first (a milestone track offers its next tier). Ties keep the catalogue's category order. Never a share of the whole
 * catalogue: each is one achievement's own measure.
 */
export function closestToEarning(concepts: readonly ConceptView[], limit: number): NextUpItem[] {
  const items: NextUpItem[] = []
  for (const concept of concepts) {
    const progress = concept.progress
    if (!progress || progress.threshold <= 0 || progress.current <= 0 || progress.current >= progress.threshold) continue
    const next = concept.tiers?.find((tier) => !tier.award) ?? null
    if (concept.kind === 'track' && !next) continue
    items.push({
      concept, progress,
      name: next ? next.name : concept.name,
      trackName: next ? concept.name : null,
      artworkKey: next ? next.key : concept.artworkKey,
    })
  }
  const ratio = (item: NextUpItem) => item.progress.current / item.progress.threshold
  return items.sort((a, b) => ratio(b) - ratio(a)).slice(0, limit)
}

// ---- Notifications (§10) ------------------------------------------------------------------------------------------

export interface NotificationItem {
  id: string
  key: string
  name: string
  accomplishment: string
  artworkKey: string
  secret: boolean
  secretArtwork?: SecretArtwork
}

/** One consolidated celebration: the highest new tier per track, most prestigious first. Display fields only. */
export function notificationItems(awards: readonly Award[]): NotificationItem[] {
  return highestPerTrack(awards)
    .sort((a, b) => prestige(b) - prestige(a) || newestFirst(a, b))
    .map((award) => ({
      id: award.id, key: award.key, name: award.name, accomplishment: accomplishment(award),
      artworkKey: award.superseded ? DEFINITIONS[award.key].supersededBy! : award.key,
      secret: !!award.secret, secretArtwork: secretArtworkOf(award),
    }))
}

/** Artwork key for an award: a superseded version uses its successor's medal. */
export const artworkKeyOf = (award: Pick<Award, 'key' | 'superseded'>) =>
  award.superseded ? DEFINITIONS[award.key].supersededBy! : award.key

export const secretArtworkOf = ({ secret }: Pick<Award, 'secret'>): SecretArtwork | undefined =>
  secret ? { kind: secret.kind, customUrl: secret.customUrl, photoUrl: secret.photoUrl, legacyUrl: secret.legacyUrl } : undefined

// ---- Community profiles (§8) --------------------------------------------------------------------------------------

export interface ProfileEntry {
  /** Concept id, or the secret key. */
  id: string
  artworkKey: string
  name: string
  /** The tier's accomplishment for a track ("100 shows"), otherwise the description. */
  description: string
  /** Earned years of a yearly achievement, newest first; empty for a lifetime one. */
  years: number[]
  secret: boolean
  secretArtwork?: SecretArtwork
  /** Latest recorded award of the entry; orders the list. */
  recordedAt: string
}

/**
 * What another member sees: earned achievements only. One entry per track (its highest earned tier), one per standalone
 * achievement with its earned years, one per earned secret with its years. No locked achievement, progress, evidence,
 * percentage, retired or financial key. Newest first.
 */
export function profileEntries(awards: readonly Award[]): ProfileEntry[] {
  const entries = new Map<string, { awards: Award[]; top: Award }>()
  for (const award of awards) {
    const id = award.secret ? award.key : award.concept ?? award.key
    const entry = entries.get(id)
    if (!entry) { entries.set(id, { awards: [award], top: award }); continue }
    entry.awards.push(award)
    if (award.tier && entry.top.tier && award.tier.tier > entry.top.tier.tier) entry.top = award
  }
  return [...entries.entries()].map(([id, { awards: held, top }]): ProfileEntry => ({
    id,
    artworkKey: artworkKeyOf(top),
    name: top.name,
    description: top.tier ? accomplishment(top) : top.description,
    years: [...new Set(held.map((award) => award.scopeYear).filter((year): year is number => year !== null))].sort((a, b) => b - a),
    secret: !!top.secret,
    secretArtwork: secretArtworkOf(top),
    recordedAt: held.map((award) => award.recordedAt).sort().at(-1)!,
  })).sort((a, b) => Date.parse(b.recordedAt) - Date.parse(a.recordedAt) || a.name.localeCompare(b.name))
}
