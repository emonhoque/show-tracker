// ---------------------------------------------------------------------------
// Badge definitions: types, image helper and the badge registry. Pure data with
// no database access, so both the evaluator (lib/badges.ts, service-role) and
// session-scoped readers such as the Home dashboard can import it. lib/badges.ts
// re-exports everything here, so existing imports are unchanged.
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// 1. Types
// ---------------------------------------------------------------------------

export type BadgeCategory =
  | 'attendance'
  | 'streaks'
  | 'venues'
  | 'artists'
  | 'social'
  | 'merch'

export type BadgeScope = 'lifetime' | 'year'

export interface BadgeDefinition {
  key: string
  name: string
  description: string
  category: BadgeCategory
  scope: BadgeScope
  /** Human-readable explanation of the unlock criteria */
  criteria: string
  /** Optional threshold used for progress display */
  threshold?: number
}

export interface UnlockedBadge {
  badge_key: string
  scope_year: number | null
  unlocked_at: string
  metadata: Record<string, unknown> | null
}

export interface BadgeWithStatus extends BadgeDefinition {
  unlocked: boolean
  unlocked_at: string | null
  scope_year: number | null
  metadata: Record<string, unknown> | null
}

// ---------------------------------------------------------------------------
// 2. Badge image helper
// ---------------------------------------------------------------------------

const BADGE_IMAGE_BASE = process.env.NEXT_PUBLIC_BADGE_IMAGE_BASE ?? ''

/**
 * Returns the image URL for a badge, or null if no base URL is configured.
 * Convention: `{base}/{badge_key}.png`  (same image regardless of year)
 */
export function getBadgeImageUrl(badgeKey: string): string | null {
  if (!BADGE_IMAGE_BASE) return null
  return `${BADGE_IMAGE_BASE}/${badgeKey}.png`
}

// ---------------------------------------------------------------------------
// 3. Badge registry
// ---------------------------------------------------------------------------

export const BADGE_DEFINITIONS: BadgeDefinition[] = [
  // ======== LIFETIME BADGES ========

  // ---- Attendance Milestones (lifetime) ----
  {
    key: 'first_show',
    name: 'Debut',
    description: 'You made it to your first show.',
    category: 'attendance',
    scope: 'lifetime',
    criteria: 'RSVP "going" to at least 1 past show.',
    threshold: 1,
  },
  {
    key: 'shows_5',
    name: 'Getting Hooked',
    description: '5 shows deep — no turning back now.',
    category: 'attendance',
    scope: 'lifetime',
    criteria: 'Attend 5 past shows.',
    threshold: 5,
  },
  {
    key: 'shows_10',
    name: 'Double Digits',
    description: '10 shows in the books.',
    category: 'attendance',
    scope: 'lifetime',
    criteria: 'Attend 10 past shows.',
    threshold: 10,
  },
  {
    key: 'shows_25',
    name: 'Veteran',
    description: '25 shows — you\'ve earned your stripes.',
    category: 'attendance',
    scope: 'lifetime',
    criteria: 'Attend 25 past shows.',
    threshold: 25,
  },
  {
    key: 'shows_50',
    name: 'Fifty Club',
    description: '50 shows. Legend status.',
    category: 'attendance',
    scope: 'lifetime',
    criteria: 'Attend 50 past shows.',
    threshold: 50,
  },
  {
    key: 'shows_100',
    name: 'Century',
    description: '100 shows. That\'s commitment.',
    category: 'attendance',
    scope: 'lifetime',
    criteria: 'Attend 100 past shows.',
    threshold: 100,
  },

  // ---- Venues & Cities (lifetime) ----
  {
    key: 'venue_explorer',
    name: '10 Venues',
    description: 'You\'ve been to 10 different spots.',
    category: 'venues',
    scope: 'lifetime',
    criteria: '10+ distinct venues across all attended shows.',
    threshold: 10,
  },
  {
    key: 'venue_collector',
    name: '25 Venues',
    description: '25 venues and counting.',
    category: 'venues',
    scope: 'lifetime',
    criteria: '25+ distinct venues across all attended shows.',
    threshold: 25,
  },
  {
    key: 'venue_master',
    name: '50 Venues',
    description: '50 venues — you\'ve got a map full of pins.',
    category: 'venues',
    scope: 'lifetime',
    criteria: '50+ distinct venues across all attended shows.',
    threshold: 50,
  },

  // ---- Artists (lifetime) ----
  {
    key: 'artist_devotee',
    name: 'Ride or Die',
    description: 'Seen the same artist at 5 different shows.',
    category: 'artists',
    scope: 'lifetime',
    criteria: 'Any artist appears on 5+ distinct attended shows.',
    threshold: 5,
  },
  {
    key: 'diverse_taste_5',
    name: 'Getting Around',
    description: '5 unique artists across your shows.',
    category: 'artists',
    scope: 'lifetime',
    criteria: '5+ distinct artist names across all attended shows.',
    threshold: 5,
  },
  {
    key: 'diverse_taste',
    name: 'All Over the Map',
    description: '25 unique artists across all your shows.',
    category: 'artists',
    scope: 'lifetime',
    criteria: '25+ distinct artist names across all attended shows.',
    threshold: 25,
  },
  {
    key: 'diverse_taste_50',
    name: 'Music Encyclopedia',
    description: '50 unique artists — your taste is massive.',
    category: 'artists',
    scope: 'lifetime',
    criteria: '50+ distinct artist names across all attended shows.',
    threshold: 50,
  },
  {
    key: 'diverse_taste_100',
    name: 'Walking Festival',
    description: '100 unique artists. You ARE a festival lineup.',
    category: 'artists',
    scope: 'lifetime',
    criteria: '100+ distinct artist names across all attended shows.',
    threshold: 100,
  },
  {
    key: 'diverse_taste_250',
    name: 'Human Algorithm',
    description: '250 unique artists. Spotify could never.',
    category: 'artists',
    scope: 'lifetime',
    criteria: '250+ distinct artist names across all attended shows.',
    threshold: 250,
  },
  {
    key: 'diverse_taste_500',
    name: 'Genre Doesn\'t Exist',
    description: '500 unique artists. You\'ve transcended taste.',
    category: 'artists',
    scope: 'lifetime',
    criteria: '500+ distinct artist names across all attended shows.',
    threshold: 500,
  },

  // ---- Social (lifetime) ----
  {
    key: 'dynamic_duo',
    name: 'Dynamic Duo',
    description: '5 shows with the same person.',
    category: 'social',
    scope: 'lifetime',
    criteria: 'Any other user co-attended 5+ of the same shows.',
    threshold: 5,
  },
  {
    key: 'inseparable',
    name: 'Inseparable',
    description: '10 shows with the same person.',
    category: 'social',
    scope: 'lifetime',
    criteria: 'Any other user co-attended 10+ of the same shows.',
    threshold: 10,
  },
  {
    key: 'the_crew',
    name: 'The Crew',
    description: 'Shared shows with 5 different people.',
    category: 'social',
    scope: 'lifetime',
    criteria: '5+ distinct co-attendees across all attended shows.',
    threshold: 5,
  },

  // ======== YEAR-SCOPED BADGES ========

  // ---- Attendance (year) ----
  {
    key: 'yearly_warrior',
    name: 'Year Warrior',
    description: '12+ shows this year. One a month.',
    category: 'attendance',
    scope: 'year',
    criteria: '12+ attended shows in the target year.',
    threshold: 12,
  },

  // ---- Streaks & Timing (year) ----
  {
    key: 'back_to_back',
    name: 'Back to Back',
    description: 'Shows on consecutive nights.',
    category: 'streaks',
    scope: 'year',
    criteria: 'Two attended shows in the same year whose dates are exactly 1 day apart.',
  },
  {
    key: 'three_in_a_week',
    name: 'Three-Peat',
    description: '3 shows in a single week.',
    category: 'streaks',
    scope: 'year',
    criteria: 'Sliding 7-day window within the year containing 3+ attended shows.',
  },
  {
    key: 'weekend_warrior',
    name: 'Weekend Warrior',
    description: '5 weekend shows this year.',
    category: 'streaks',
    scope: 'year',
    criteria: '5+ attended shows in the year falling on Fri/Sat/Sun.',
    threshold: 5,
  },
  {
    key: 'monthly_streak_3',
    name: 'On a Roll',
    description: 'A show every month for 3 months straight.',
    category: 'streaks',
    scope: 'year',
    criteria: '3 consecutive calendar months within the year each containing 1+ attended show.',
  },
  {
    key: 'night_owl',
    name: 'Night Owl',
    description: 'Caught a show starting at 10 PM or later.',
    category: 'streaks',
    scope: 'year',
    criteria: 'An attended show in the year with time_local >= "22:00".',
  },
  {
    key: 'early_bird',
    name: 'Early Bird',
    description: 'Caught a show starting at 5 PM or earlier.',
    category: 'streaks',
    scope: 'year',
    criteria: 'An attended show in the year with time_local <= "17:00".',
  },

  // ---- Venues & Cities (year) ----
  {
    key: 'venue_regular',
    name: 'Regular',
    description: 'Same venue 5 times this year.',
    category: 'venues',
    scope: 'year',
    criteria: 'Any single venue appears 5+ times in attended shows within the year.',
    threshold: 5,
  },
  {
    key: 'city_hopper',
    name: 'City Hopper',
    description: 'Shows in 3+ different cities.',
    category: 'venues',
    scope: 'year',
    criteria: '3+ distinct cities across attended shows within the year.',
    threshold: 3,
  },
  {
    key: 'home_turf',
    name: 'Home Turf',
    description: '10 shows in one city.',
    category: 'venues',
    scope: 'year',
    criteria: 'Any single city appears 10+ times in attended shows within the year.',
    threshold: 10,
  },

  // ---- Artists (year) ----
  {
    key: 'artist_fan',
    name: 'Super Fan',
    description: 'Same artist at 3 different shows.',
    category: 'artists',
    scope: 'year',
    criteria: 'Any artist appears on 3+ distinct attended shows within the year.',
    threshold: 3,
  },
  {
    key: 'headliner_collector',
    name: 'Headliner Hunter',
    description: '10 unique headliners this year.',
    category: 'artists',
    scope: 'year',
    criteria: '10+ distinct "Headliner" artist names across attended shows within the year.',
    threshold: 10,
  },
  {
    key: 'local_champion',
    name: 'Local Supporter',
    description: '10 shows with a local act on the bill.',
    category: 'artists',
    scope: 'year',
    criteria: '10+ attended shows within the year that include a "Local" artist.',
    threshold: 10,
  },

  // ---- Social (year) ----
  {
    key: 'solo_adventurer',
    name: 'Lone Wolf',
    description: 'Went to a show solo.',
    category: 'social',
    scope: 'year',
    criteria: 'At least 1 attended show within the year where the user is the only "going" RSVP.',
  },
  {
    key: 'squad_goals',
    name: 'Squad Up',
    description: 'Rolled up with 5+ other people.',
    category: 'social',
    scope: 'year',
    criteria: 'An attended show within the year with 6+ total "going" RSVPs.',
  },
  {
    key: 'social_butterfly',
    name: 'Social Butterfly',
    description: 'Shared shows with 10 different people.',
    category: 'social',
    scope: 'year',
    criteria: '10+ distinct co-attendees across attended shows within the year.',
    threshold: 10,
  },

  // ======== MERCH LIFETIME BADGES ========

  {
    key: 'first_merch',
    name: 'Souvenir',
    description: 'Your first piece of merch.',
    category: 'merch',
    scope: 'lifetime',
    criteria: 'Own 1+ merch item.',
    threshold: 1,
  },
  {
    key: 'merch_10',
    name: 'Collector',
    description: '10 items in the collection.',
    category: 'merch',
    scope: 'lifetime',
    criteria: 'Own 10+ merch items.',
    threshold: 10,
  },
  {
    key: 'merch_25',
    name: 'Hoarder',
    description: '25 items — you might need more closet space.',
    category: 'merch',
    scope: 'lifetime',
    criteria: 'Own 25+ merch items.',
    threshold: 25,
  },
  {
    key: 'merch_50',
    name: 'Walking Merch Booth',
    description: '50 pieces. You ARE the merch table.',
    category: 'merch',
    scope: 'lifetime',
    criteria: 'Own 50+ merch items.',
    threshold: 50,
  },
  {
    key: 'merch_signed',
    name: 'Autograph Hunter',
    description: 'Got your first signed item.',
    category: 'merch',
    scope: 'lifetime',
    criteria: 'Own 1+ signed merch item.',
    threshold: 1,
  },
  {
    key: 'merch_signed_5',
    name: 'Pen Pal',
    description: '5 signed items in the collection.',
    category: 'merch',
    scope: 'lifetime',
    criteria: 'Own 5+ signed merch items.',
    threshold: 5,
  },
  {
    key: 'merch_limited',
    name: 'Rare Find',
    description: 'Own a limited edition piece.',
    category: 'merch',
    scope: 'lifetime',
    criteria: 'Own 1+ limited edition merch item.',
    threshold: 1,
  },
  {
    key: 'merch_artist_variety',
    name: 'Merch Sampler',
    description: 'Merch from 5 different artists.',
    category: 'merch',
    scope: 'lifetime',
    criteria: '5+ distinct artists across merch items.',
    threshold: 5,
  },
  {
    key: 'merch_artist_variety_10',
    name: 'Brand Ambassador',
    description: 'Merch from 10 different artists.',
    category: 'merch',
    scope: 'lifetime',
    criteria: '10+ distinct artists across merch items.',
    threshold: 10,
  },
  {
    key: 'merch_big_spender',
    name: 'Big Spender',
    description: 'Spent $500+ on merch total.',
    category: 'merch',
    scope: 'lifetime',
    criteria: 'Total merch spend >= $500 (50000 minor units).',
    threshold: 50000,
  },
  {
    key: 'merch_whale',
    name: 'The Whale',
    description: 'Spent $1,000+ on merch total.',
    category: 'merch',
    scope: 'lifetime',
    criteria: 'Total merch spend >= $1,000 (100000 minor units).',
    threshold: 100000,
  },
  {
    key: 'merch_category_variety',
    name: 'A Bit of Everything',
    description: 'Own merch across 5+ different categories.',
    category: 'merch',
    scope: 'lifetime',
    criteria: '5+ distinct categories across merch items.',
    threshold: 5,
  },
  {
    key: 'merch_custom',
    name: 'DIY Fan',
    description: 'Own a custom or fan-made piece.',
    category: 'merch',
    scope: 'lifetime',
    criteria: 'Own 1+ custom/fan-made merch item.',
    threshold: 1,
  },

  // ======== MERCH YEAR-SCOPED BADGES ========

  {
    key: 'merch_yearly_5',
    name: 'Yearly Haul',
    description: '5 merch items acquired this year.',
    category: 'merch',
    scope: 'year',
    criteria: '5+ merch items with purchase_date in the target year.',
    threshold: 5,
  },
  {
    key: 'merch_show_linked',
    name: 'Show Shopper',
    description: 'Bought merch at 3 different shows this year.',
    category: 'merch',
    scope: 'year',
    criteria: '3+ distinct show_id links on merch items with purchase_date in the target year.',
    threshold: 3,
  },

]

/**
 * Display fields of a secret badge's merch companion (`secret_merch_<name>`), derived from its artist definition.
 * Shared by the owner's Badges page and every reader of the community projection, so they always agree.
 */
export function secretBadgeDisplay(kind: 'artist' | 'merch', name: string, description: string) {
  return kind === 'merch' ? { name: `${name} (Merch)`, description: 'Own merch from this artist.' } : { name, description }
}

/** Category used for a secret badge's placeholder icon: artist badges unlock by attendance, merch ones by ownership. */
export const secretBadgeCategory = (kind: 'artist' | 'merch'): BadgeCategory => (kind === 'merch' ? 'merch' : 'artists')

/** An earned badge ready to display: registry or unlocked secret (MAINT-07.2). */
export interface EarnedBadgeDisplay {
  key: string
  name: string
  description: string
  category: BadgeCategory
  scopeYear: number | null
  unlockedAt: string
  imageUrl: string | null
  /** An unlocked secret badge: its artwork is loaded through the image proxy, like on the owner's Badges page. */
  secret: boolean
}

/** One row of public.member_badges (MIG-031). The secret_* columns are set only for an earned secret badge. */
export interface ProjectedBadgeRow {
  badge_key: string
  scope_year: number | null
  unlocked_at: string
  secret_kind?: 'artist' | 'merch' | null
  secret_name?: string | null
  secret_description?: string | null
  secret_image_url?: string | null
}

/**
 * Display fields for projected badge rows, newest first. Registry badges take their definition; secret badges take the
 * projected fields. A key that is neither (a retired badge) is skipped, and a duplicate key and year appears once.
 */
export function projectedBadges(rows: readonly ProjectedBadgeRow[]): EarnedBadgeDisplay[] {
  const seen = new Set<string>()
  return rows
    .flatMap((row): EarnedBadgeDisplay[] => {
      const id = `${row.badge_key}|${row.scope_year ?? ''}`
      if (seen.has(id)) return []
      seen.add(id)
      const definition = BADGE_MAP[row.badge_key]
      if (definition) {
        return [{
          key: row.badge_key, name: definition.name, description: definition.description, category: definition.category,
          scopeYear: row.scope_year, unlockedAt: row.unlocked_at, imageUrl: getBadgeImageUrl(row.badge_key), secret: false,
        }]
      }
      if ((row.secret_kind === 'artist' || row.secret_kind === 'merch') && row.secret_name) {
        const display = secretBadgeDisplay(row.secret_kind, row.secret_name, row.secret_description ?? '')
        return [{
          key: row.badge_key, name: display.name, description: display.description, category: secretBadgeCategory(row.secret_kind),
          scopeYear: row.scope_year, unlockedAt: row.unlocked_at, imageUrl: row.secret_image_url ?? null, secret: true,
        }]
      }
      return []
    })
    .sort((a, b) => Date.parse(b.unlockedAt) - Date.parse(a.unlockedAt))
}

/** Quick lookup map */
export const BADGE_MAP: Record<string, BadgeDefinition> = Object.fromEntries(
  BADGE_DEFINITIONS.map((b) => [b.key, b]),
)

export const LIFETIME_BADGES = BADGE_DEFINITIONS.filter((b) => b.scope === 'lifetime')
export const YEAR_BADGES = BADGE_DEFINITIONS.filter((b) => b.scope === 'year')
