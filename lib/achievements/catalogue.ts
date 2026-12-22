// ---------------------------------------------------------------------------
// Achievement catalogue (MAINT-12, DEC-236): every stored badge key the application knows, with its status, lineage,
// concept, track and tier, category, scope, wording, progress kind and flags. Pure data, no database access: the server
// evaluator, the presentation helpers and every surface read it. The database mirrors the key list in
// private.badge_registry() (MIG-040, last replaced by MIG-103); tests/achievements/achievements.test.mjs asserts that the two agree.
//
//   active      evaluated and shown (64 definitions in 39 concepts, 9 tracks with 34 tiers)
//   superseded  an earlier version of an active achievement: never evaluated again, its awards shown under the concept
//   retired     never evaluated and never shown anywhere; stored rows are preserved
//
// Secret achievements (`secret_*` keys) are curated in the database and are not part of this catalogue.
// ---------------------------------------------------------------------------

export type AchievementCategory =
  | 'milestones'
  | 'artists'
  | 'exploration'
  | 'festivals'
  | 'experiences'
  | 'community'
  | 'collection'

export type AchievementScope = 'lifetime' | 'year'

/**
 * What the Badges page shows while an achievement is locked: a lifetime count, this year's count, or nothing. Only an
 * achievement with a natural counter has one; a single event (Night Owl, Doubleheader, ...) is earned or not.
 */
export type ProgressKind = 'count' | 'year' | 'months' | 'none'

export interface TrackTier {
  /** Track (concept) id. */
  track: string
  /** 1-based position in the track. */
  tier: number
  threshold: number
}

export interface AchievementDefinition {
  key: string
  status: 'active' | 'superseded'
  name: string
  /** Member-facing flavour text. */
  description: string
  /** The exact requirement, in words. */
  requirement: string
  category: AchievementCategory
  scope: AchievementScope
  /** Card the achievement belongs to: a track id or the lineage of a standalone achievement. */
  concept: string
  /** One achievement across its versions; each track tier is its own lineage. */
  lineage: string
  tier?: TrackTier
  progress: ProgressKind
  /** Depends on which artists the member saw, so an Artists Seen correction may remove it (MAINT-09). */
  artistDependent: boolean
  /** Rule version recorded in award metadata (`rule: "<key>@<version>"`). */
  ruleVersion: number
  /** For a superseded key: the active key that replaced it. */
  supersededBy?: string
}

export interface TrackDefinition {
  id: string
  name: string
  category: AchievementCategory
  /** Plural unit for progress text, e.g. "shows". */
  unit: string
  /** Singular unit, e.g. "show". */
  unitOne: string
  keys: string[]
}

export const CATEGORY_LABELS: Readonly<Record<AchievementCategory, string>> = {
  milestones: 'Milestones',
  artists: 'Artists',
  exploration: 'Exploration',
  festivals: 'Festivals & Tours',
  experiences: 'Experiences',
  community: 'Community',
  collection: 'Collection',
}

export const CATEGORY_ORDER: readonly AchievementCategory[] = [
  'milestones', 'artists', 'exploration', 'festivals', 'experiences', 'community', 'collection',
]

export const TRACKS: readonly TrackDefinition[] = [
  { id: 'show_attendance', name: 'Show Attendance', category: 'milestones', unit: 'shows', unitOne: 'show',
    keys: ['first_show', 'shows_5', 'shows_10', 'shows_25', 'shows_50', 'shows_100', 'shows_250'] },
  { id: 'artist_discovery', name: 'Artist Discovery', category: 'milestones', unit: 'artists', unitOne: 'artist',
    keys: ['diverse_taste_5', 'diverse_taste', 'diverse_taste_50', 'diverse_taste_100', 'diverse_taste_250', 'diverse_taste_500', 'diverse_taste_1000'] },
  { id: 'venue_exploration', name: 'Venue Exploration', category: 'milestones', unit: 'venues', unitOne: 'venue',
    keys: ['venue_explorer', 'venue_collector', 'venue_master', 'venues_100'] },
  { id: 'new_territory', name: 'New Territory', category: 'exploration', unit: 'cities', unitOne: 'city',
    keys: ['cities_5', 'cities_10'] },
  { id: 'around_the_world', name: 'Around the World', category: 'exploration', unit: 'countries', unitOne: 'country',
    keys: ['countries_2', 'countries_3', 'countries_4', 'countries_5'] },
  { id: 'co_attendance', name: 'Co-attendance', category: 'community', unit: 'shows with one member', unitOne: 'show with one member',
    keys: ['dynamic_duo', 'inseparable'] },
  { id: 'merch_collection', name: 'Merch Collection', category: 'collection', unit: 'items', unitOne: 'item',
    keys: ['first_merch', 'merch_10', 'merch_25', 'merch_50'] },
  { id: 'signed_collection', name: 'Signed Collection', category: 'collection', unit: 'signed items', unitOne: 'signed item',
    keys: ['merch_signed', 'merch_signed_5'] },
  { id: 'artist_collection', name: 'Artist Collection', category: 'collection', unit: 'merch artists', unitOne: 'merch artist',
    keys: ['merch_artist_variety', 'merch_artist_variety_10'] },
]

type Row = Omit<AchievementDefinition, 'status' | 'lineage' | 'concept' | 'ruleVersion' | 'artistDependent' | 'progress'> &
  Partial<Pick<AchievementDefinition, 'lineage' | 'concept' | 'ruleVersion' | 'artistDependent' | 'progress'>>

const tier = (track: string, tierNumber: number, threshold: number): TrackTier => ({ track, tier: tierNumber, threshold })

const ACTIVE: Row[] = [
  // ---- Milestones -------------------------------------------------------------------------------------------------
  { key: 'first_show', name: 'Debut', description: 'You made it to your first show.', requirement: 'Attend 1 show.',
    category: 'milestones', scope: 'lifetime', tier: tier('show_attendance', 1, 1), progress: 'count' },
  { key: 'shows_5', name: 'Getting Hooked', description: 'Five shows deep. No turning back now.', requirement: 'Attend 5 shows.',
    category: 'milestones', scope: 'lifetime', tier: tier('show_attendance', 2, 5), progress: 'count' },
  { key: 'shows_10', name: 'Double Digits', description: 'Ten shows in the books.', requirement: 'Attend 10 shows.',
    category: 'milestones', scope: 'lifetime', tier: tier('show_attendance', 3, 10), progress: 'count' },
  { key: 'shows_25', name: 'Veteran', description: 'Twenty-five shows. You have earned your stripes.', requirement: 'Attend 25 shows.',
    category: 'milestones', scope: 'lifetime', tier: tier('show_attendance', 4, 25), progress: 'count' },
  { key: 'shows_50', name: 'Fifty Club', description: 'Fifty shows and still going.', requirement: 'Attend 50 shows.',
    category: 'milestones', scope: 'lifetime', tier: tier('show_attendance', 5, 50), progress: 'count' },
  { key: 'shows_100', name: 'Century', description: 'One hundred shows. That is commitment.', requirement: 'Attend 100 shows.',
    category: 'milestones', scope: 'lifetime', tier: tier('show_attendance', 6, 100), progress: 'count' },
  { key: 'shows_250', name: 'Legend', description: 'Two hundred and fifty shows. A true lifer.', requirement: 'Attend 250 shows.',
    category: 'milestones', scope: 'lifetime', tier: tier('show_attendance', 7, 250), progress: 'count' },
  { key: 'diverse_taste_5', name: 'Getting Around', description: 'Five different artists seen live.', requirement: 'See 5 different artists.',
    category: 'milestones', scope: 'lifetime', tier: tier('artist_discovery', 1, 5), progress: 'count', artistDependent: true },
  { key: 'diverse_taste', name: 'All Over the Map', description: 'Twenty-five different artists seen live.', requirement: 'See 25 different artists.',
    category: 'milestones', scope: 'lifetime', tier: tier('artist_discovery', 2, 25), progress: 'count', artistDependent: true },
  { key: 'diverse_taste_50', name: 'Music Encyclopedia', description: 'Fifty different artists. Wide-ranging taste.', requirement: 'See 50 different artists.',
    category: 'milestones', scope: 'lifetime', tier: tier('artist_discovery', 3, 50), progress: 'count', artistDependent: true },
  { key: 'diverse_taste_100', name: 'Walking Festival', description: 'One hundred different artists. That is a festival lineup.', requirement: 'See 100 different artists.',
    category: 'milestones', scope: 'lifetime', tier: tier('artist_discovery', 4, 100), progress: 'count', artistDependent: true },
  { key: 'diverse_taste_250', name: 'Human Algorithm', description: 'Two hundred and fifty artists. Few playlists go that deep.', requirement: 'See 250 different artists.',
    category: 'milestones', scope: 'lifetime', tier: tier('artist_discovery', 5, 250), progress: 'count', artistDependent: true },
  { key: 'diverse_taste_500', name: "Genre Doesn't Exist", description: 'Five hundred artists. Remarkable range.', requirement: 'See 500 different artists.',
    category: 'milestones', scope: 'lifetime', tier: tier('artist_discovery', 6, 500), progress: 'count', artistDependent: true },
  { key: 'diverse_taste_1000', name: 'Sound Archivist', description: 'One thousand artists. A living archive.', requirement: 'See 1,000 different artists.',
    category: 'milestones', scope: 'lifetime', tier: tier('artist_discovery', 7, 1000), progress: 'count', artistDependent: true },
  { key: 'venue_explorer', name: '10 Venues', description: 'Ten different rooms, fields and halls.', requirement: 'Attend shows at 10 different venues.',
    category: 'milestones', scope: 'lifetime', tier: tier('venue_exploration', 1, 10), progress: 'count' },
  { key: 'venue_collector', name: '25 Venues', description: 'Twenty-five venues and counting.', requirement: 'Attend shows at 25 different venues.',
    category: 'milestones', scope: 'lifetime', tier: tier('venue_exploration', 2, 25), progress: 'count' },
  { key: 'venue_master', name: '50 Venues', description: 'Fifty venues. A map full of pins.', requirement: 'Attend shows at 50 different venues.',
    category: 'milestones', scope: 'lifetime', tier: tier('venue_exploration', 3, 50), progress: 'count' },
  { key: 'venues_100', name: 'World Tour', description: 'One hundred venues. You have seen them all.', requirement: 'Attend shows at 100 different venues.',
    category: 'milestones', scope: 'lifetime', tier: tier('venue_exploration', 4, 100), progress: 'count' },
  { key: 'yearly_warrior', name: 'Year Warrior', description: 'At least a show a month, on average.', requirement: 'Attend 12 shows in one year.',
    category: 'milestones', scope: 'year', progress: 'year' },

  // ---- Artists ----------------------------------------------------------------------------------------------------
  { key: 'artist_devotee', name: 'Ride or Die', description: 'The same artist at five different shows.', requirement: 'See one artist at 5 different shows.',
    category: 'artists', scope: 'lifetime', progress: 'count', artistDependent: true },
  { key: 'artist_fan', name: 'Super Fan', description: 'Three shows with the same artist in one year.', requirement: 'See one artist at 3 different shows in one year.',
    category: 'artists', scope: 'year', progress: 'year', artistDependent: true },
  { key: 'headliner_collector', name: 'Headliner Hunter', description: 'Ten different headliners in one year.', requirement: 'See 10 different headliners in one year.',
    category: 'artists', scope: 'year', progress: 'year', artistDependent: true },
  { key: 'local_champion', name: 'Local Supporter', description: 'Showing up for the local scene.', requirement: 'See a local act at 10 different shows in one year.',
    category: 'artists', scope: 'year', progress: 'year', artistDependent: true },
  { key: 'then_and_now', name: 'Then and Now', description: 'An artist you saw again years later.', requirement: 'See the same artist again at least five years after you first saw them.',
    category: 'artists', scope: 'lifetime', progress: 'none', artistDependent: true },
  { key: 'moved_up', name: 'Moved Up', description: 'You saw them before they headlined.', requirement: 'See an artist headline after seeing them as a support or local act.',
    category: 'artists', scope: 'lifetime', progress: 'none', artistDependent: true },

  // ---- Exploration ------------------------------------------------------------------------------------------------
  { key: 'venue_regular', name: 'Regular', description: 'They know you by now.', requirement: 'Attend 5 shows at one venue in one year.',
    category: 'exploration', scope: 'year', progress: 'year' },
  { key: 'city_hopper', name: 'City Hopper', description: 'Shows in three different cities in one year.', requirement: 'Attend shows in 3 different cities in one year.',
    category: 'exploration', scope: 'year', progress: 'year' },
  { key: 'home_turf', name: 'Home Turf', description: 'Ten shows in one city in one year.', requirement: 'Attend 10 shows in one city in one year.',
    category: 'exploration', scope: 'year', progress: 'year' },
  { key: 'cities_5', name: 'New Territory', description: 'Five different cities.', requirement: 'Attend shows in 5 different cities.',
    category: 'exploration', scope: 'lifetime', tier: tier('new_territory', 1, 5), progress: 'count' },
  { key: 'cities_10', name: 'New Territory', description: 'Ten different cities.', requirement: 'Attend shows in 10 different cities.',
    category: 'exploration', scope: 'lifetime', tier: tier('new_territory', 2, 10), progress: 'count' },
  // It starts at two: everyone has been to a show in one country. The country is the one the Passport counts (countedCountry).
  { key: 'countries_2', name: 'Border Crossing', description: 'Shows in two different countries.', requirement: 'Attend shows in 2 different countries.',
    category: 'exploration', scope: 'lifetime', tier: tier('around_the_world', 1, 2), progress: 'count' },
  { key: 'countries_3', name: 'Stamp Collector', description: 'Three countries. The passport is filling up.', requirement: 'Attend shows in 3 different countries.',
    category: 'exploration', scope: 'lifetime', tier: tier('around_the_world', 2, 3), progress: 'count' },
  { key: 'countries_4', name: 'Frequent Flyer', description: 'Four countries. The suitcase stays packed.', requirement: 'Attend shows in 4 different countries.',
    category: 'exploration', scope: 'lifetime', tier: tier('around_the_world', 3, 4), progress: 'count' },
  { key: 'countries_5', name: 'Mr. Worldwide', description: 'Five countries. The whole world is your venue.', requirement: 'Attend shows in 5 different countries.',
    category: 'exploration', scope: 'lifetime', tier: tier('around_the_world', 4, 5), progress: 'count' },

  // ---- Festivals & Tours ------------------------------------------------------------------------------------------
  { key: 'festival_debut', name: 'Festival Debut', description: 'Your first festival.', requirement: 'Attend a show in an event group classified as a festival.',
    category: 'festivals', scope: 'lifetime', progress: 'none' },
  { key: 'festival_finisher', name: 'Festival Finisher', description: 'Every day of a festival.', requirement: 'Attend a show on every date of a finished festival with at least two dates.',
    category: 'festivals', scope: 'year', progress: 'none' },
  { key: 'on_the_road', name: 'On the Road', description: 'Following a tour.', requirement: 'Attend two different dates of the same tour.',
    category: 'festivals', scope: 'year', progress: 'none' },

  // ---- Experiences ------------------------------------------------------------------------------------------------
  { key: 'back_to_back_v2', lineage: 'back_to_back', name: 'Back to Back', description: 'Shows on consecutive nights.', requirement: 'Attend shows on two consecutive dates.',
    category: 'experiences', scope: 'year', progress: 'none' },
  { key: 'three_in_a_week_v2', lineage: 'three_in_a_week', name: 'Three-Peat', description: 'Three shows in one week.', requirement: 'Attend 3 shows within 7 consecutive dates.',
    category: 'experiences', scope: 'year', progress: 'year' },
  { key: 'weekend_warrior', name: 'Weekend Warrior', description: 'Friday, Saturday and Sunday nights out.', requirement: 'Attend 5 shows on a Friday, Saturday or Sunday in one year.',
    category: 'experiences', scope: 'year', progress: 'year' },
  { key: 'monthly_streak_3', name: 'On a Roll', description: 'A show every month for three months straight.', requirement: 'Attend a show in each of three consecutive months.',
    category: 'experiences', scope: 'year', progress: 'year', ruleVersion: 2 },
  { key: 'night_owl', name: 'Night Owl', description: 'A late start.', requirement: 'Attend a show starting at 10 PM or later.',
    category: 'experiences', scope: 'year', progress: 'none' },
  { key: 'early_bird_v2', lineage: 'early_bird', name: 'Early Bird', description: 'An early start.', requirement: 'Attend a show starting before 4 PM, outside a festival.',
    category: 'experiences', scope: 'year', progress: 'none' },
  { key: 'doubleheader', name: 'Doubleheader', description: 'Two shows in one day.', requirement: 'Attend two different shows on the same date.',
    category: 'experiences', scope: 'year', progress: 'none' },
  { key: 'marathon', name: 'Marathon', description: 'Three nights in a row.', requirement: 'Attend shows on three consecutive dates.',
    category: 'experiences', scope: 'year', progress: 'year' },
  { key: 'twelve_months', name: 'Twelve Months', description: 'Every month of the year.', requirement: 'Attend a show in every month of one calendar year.',
    category: 'experiences', scope: 'year', progress: 'months' },
  { key: 'new_years_eve', name: "New Year's Eve", description: 'Seeing the year out with music.', requirement: 'Attend a show on December 31.',
    category: 'experiences', scope: 'year', progress: 'none' },

  // ---- Community --------------------------------------------------------------------------------------------------
  { key: 'dynamic_duo', name: 'Dynamic Duo', description: 'Five shows with the same member.', requirement: 'Attend 5 shows with the same member.',
    category: 'community', scope: 'lifetime', tier: tier('co_attendance', 1, 5), progress: 'count' },
  { key: 'inseparable', name: 'Inseparable', description: 'Ten shows with the same member.', requirement: 'Attend 10 shows with the same member.',
    category: 'community', scope: 'lifetime', tier: tier('co_attendance', 2, 10), progress: 'count' },
  { key: 'show_tracker_expert', name: 'Show Tracker Expert', description: 'Every guide in Explore Show Tracker, opened.', requirement: 'Open every published guide in Explore Show Tracker.',
    category: 'exploration', scope: 'lifetime', progress: 'none' },
  { key: 'the_crew', name: 'The Crew', description: 'Shows shared with five different members.', requirement: 'Attend shows with 5 different members.',
    category: 'community', scope: 'lifetime', progress: 'count' },
  { key: 'solo_adventurer', name: 'Flying Solo', description: 'No other member was going.', requirement: 'Attend a show no other member marked Going.',
    category: 'community', scope: 'year', progress: 'none' },
  { key: 'squad_goals', name: 'Squad Up', description: 'Rolled up with the crew.', requirement: 'Attend a show with at least 6 members going, you included.',
    category: 'community', scope: 'year', progress: 'none' },
  { key: 'social_butterfly', name: 'Social Butterfly', description: 'Shows shared with six different members in one year.', requirement: 'Attend shows with 6 different members in one year.',
    category: 'community', scope: 'year', progress: 'year', ruleVersion: 2 },

  // ---- Collection -------------------------------------------------------------------------------------------------
  { key: 'first_merch', name: 'Souvenir', description: 'Your first piece of merch.', requirement: 'Add 1 merch item.',
    category: 'collection', scope: 'lifetime', tier: tier('merch_collection', 1, 1), progress: 'count' },
  { key: 'merch_10', name: 'Collector', description: 'Ten items in the collection.', requirement: 'Add 10 merch items.',
    category: 'collection', scope: 'lifetime', tier: tier('merch_collection', 2, 10), progress: 'count' },
  { key: 'merch_25', name: 'Dedicated Collector', description: 'Twenty-five items. A proper collection.', requirement: 'Add 25 merch items.',
    category: 'collection', scope: 'lifetime', tier: tier('merch_collection', 3, 25), progress: 'count' },
  { key: 'merch_50', name: 'Walking Merch Booth', description: 'Fifty pieces. You could run the merch table.', requirement: 'Add 50 merch items.',
    category: 'collection', scope: 'lifetime', tier: tier('merch_collection', 4, 50), progress: 'count' },
  { key: 'merch_signed', name: 'Autograph Hunter', description: 'Your first signed item.', requirement: 'Add 1 signed item.',
    category: 'collection', scope: 'lifetime', tier: tier('signed_collection', 1, 1), progress: 'count' },
  { key: 'merch_signed_5', name: 'Pen Pal', description: 'Five signed items in the collection.', requirement: 'Add 5 signed items.',
    category: 'collection', scope: 'lifetime', tier: tier('signed_collection', 2, 5), progress: 'count' },
  { key: 'merch_artist_variety', name: 'Merch Sampler', description: 'Merch from five different artists.', requirement: 'Add merch from 5 different artists.',
    category: 'collection', scope: 'lifetime', tier: tier('artist_collection', 1, 5), progress: 'count' },
  { key: 'merch_artist_variety_10', name: 'Brand Ambassador', description: 'Merch from ten different artists.', requirement: 'Add merch from 10 different artists.',
    category: 'collection', scope: 'lifetime', tier: tier('artist_collection', 2, 10), progress: 'count' },
  { key: 'merch_limited', name: 'Rare Find', description: 'A limited-edition piece.', requirement: 'Add 1 limited-edition item.',
    category: 'collection', scope: 'lifetime', progress: 'none' },
  { key: 'merch_custom', name: 'DIY Fan', description: 'A custom or fan-made piece.', requirement: 'Add 1 custom or fan-made item.',
    category: 'collection', scope: 'lifetime', progress: 'none' },
]

/** Earlier storage keys resolve to the current catalogue copy and concept. */
const SUPERSEDED = {
  back_to_back: 'back_to_back_v2',
  three_in_a_week: 'three_in_a_week_v2',
  early_bird: 'early_bird_v2',
} as const

function complete(row: Row): AchievementDefinition {
  const lineage = row.lineage ?? row.key
  return {
    ...row,
    status: 'active',
    lineage,
    concept: row.tier ? row.tier.track : lineage,
    ruleVersion: row.ruleVersion ?? 1,
    artistDependent: row.artistDependent ?? false,
    progress: row.progress ?? 'none',
  }
}

export const ACTIVE_DEFINITIONS: readonly AchievementDefinition[] = ACTIVE.map(complete)
export const SUPERSEDED_DEFINITIONS: readonly AchievementDefinition[] = Object.entries(SUPERSEDED).map(([key, supersededBy]) => ({
  ...ACTIVE_DEFINITIONS.find((definition) => definition.key === supersededBy)!,
  key,
  status: 'superseded',
  ruleVersion: 1,
  supersededBy,
}))

/** Active and superseded keys: every registry key that may be displayed. */
export const DEFINITIONS: Readonly<Record<string, AchievementDefinition>> = Object.fromEntries(
  [...ACTIVE_DEFINITIONS, ...SUPERSEDED_DEFINITIONS].map((definition) => [definition.key, definition]),
)

/** Built-in keys retired permanently (DEC-236 Group H): never evaluated, never shown, rows preserved. */
export const RETIRED_KEYS: ReadonlySet<string> = new Set([
  'merch_category_variety', 'merch_big_spender', 'merch_whale', 'merch_yearly_5', 'merch_show_linked',
  'big_spender', 'cost_tracker',
])

/** Keys that measure money. Never shown or projected on any surface, even to their owner (M12-D4). */
export const FINANCIAL_KEYS: ReadonlySet<string> = new Set(['merch_big_spender', 'merch_whale', 'big_spender', 'cost_tracker'])

/** Artist-dependent keys: the MAINT-09 revocation set besides secret attendance keys (private.artist_dependent_badge). */
export const ARTIST_DEPENDENT_KEYS: readonly string[] = ACTIVE_DEFINITIONS.filter((d) => d.artistDependent).map((d) => d.key)

/**
 * The achievements that can be earned only because two records of one person were counted as two people (B-90, DEC-267
 * requirement 6): a pair, a crew, a squad and the member count. These are the only awards the double-count archive
 * (MIG-055, `private.counting_dependent_badge`) may ever move out of the active collection; tests assert that the
 * database list and this one agree. Flying Solo is not here: counting one person twice can only make it harder to earn.
 */
export const COUNTING_DEPENDENT_KEYS: readonly string[] = ['dynamic_duo', 'inseparable', 'the_crew', 'squad_goals', 'social_butterfly']

export type KeyStatus = 'active' | 'superseded' | 'retired' | 'secret' | 'unknown'

/** How a stored key is treated. Anything not in the catalogue and not a secret key is private and never shown. */
export function keyStatus(key: string): KeyStatus {
  const definition = DEFINITIONS[key]
  if (definition) return definition.status
  if (RETIRED_KEYS.has(key) || key.startsWith('artist_seen:')) return 'retired'
  if (key.startsWith('secret_')) return 'secret'
  return 'unknown'
}

/** One visible card: a track or a standalone lineage. */
export interface ConceptDefinition {
  id: string
  name: string
  category: AchievementCategory
  scope: AchievementScope
  kind: 'track' | 'standalone'
  /** Active keys: a track's tiers in order, or the standalone's one active key. */
  keys: string[]
  track?: TrackDefinition
}

export const CONCEPTS: readonly ConceptDefinition[] = (() => {
  const seen = new Map<string, ConceptDefinition>()
  for (const definition of ACTIVE_DEFINITIONS) {
    if (seen.has(definition.concept)) continue
    const track = TRACKS.find((t) => t.id === definition.concept)
    seen.set(definition.concept, track
      ? { id: track.id, name: track.name, category: track.category, scope: 'lifetime', kind: 'track', keys: track.keys, track }
      : { id: definition.concept, name: definition.name, category: definition.category, scope: definition.scope, kind: 'standalone', keys: [definition.key] })
  }
  return [...seen.values()]
})()

export const CONCEPT_MAP: Readonly<Record<string, ConceptDefinition>> = Object.fromEntries(CONCEPTS.map((c) => [c.id, c]))

/** The key of a secret achievement's merchandise twin: `secret_<name>` → `secret_merch_<name>`. */
export const secretTwinKey = (key: string) => `secret_merch_${key.replace(/^secret_/, '')}`

/** Display fields of a secret achievement or its merchandise twin. Shared by the owner's page and every projection reader. */
export function secretDisplay(kind: 'artist' | 'merch', name: string, description: string) {
  return kind === 'merch' ? { name: `${name} (Merch)`, description: 'Own merch from this artist.' } : { name, description }
}

/** Requirement text for a track tier, e.g. "68 of 100 shows". */
export function progressText(current: number, threshold: number, unit: string) {
  return `${Math.min(current, threshold).toLocaleString('en-US')} of ${threshold.toLocaleString('en-US')} ${unit}`
}
