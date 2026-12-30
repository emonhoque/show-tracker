import 'server-only'
import type { SupabaseClient } from '@supabase/supabase-js'
import { featuredEntries } from '@/lib/achievements/featured'
import { trustedAvatarUrl } from '@/lib/avatar-url'
import { readBucketList } from '@/lib/bucket-list.server'
import type { AvailableFeature } from '@/lib/feature-access'
import { askMyFeatures } from '@/lib/feature-access.server'
import { goalTitle, periodState, type AttendedFact } from '@/lib/goals'
import { readAttendedFacts, readGoalRows, readGoals } from '@/lib/goals.server'
import { readMemberHallOfFame } from '@/lib/hall-of-fame.server'
import { readMemberBadges } from '@/lib/member-profile-read'
import { buildPassport } from '@/lib/passport'
import { lifetimeFigures } from '@/lib/profile-overview'
import { appDay } from '@/lib/show-calendar'
import { logStatisticsError } from '@/lib/statistics-read'
import { countryName } from '@/lib/venue-region'
import type { ProfileCardSource } from './input'

// What a profile card may be drawn from (FT-0213), read on the member's own session and only for the member. Every reader is one an existing page
// already uses, and the attended shows are read once for all of it. Nothing about money, email, tickets or the Journal is read. What is
// off for the member (Access Management) is not read. What they hide themselves is not asked here: the dialog leaves it out (input.ts withoutHidden). A part that fails is left out; the card is drawn from the rest.

/** Rows a design can use at most. */
const SHOWS = 3, ARTISTS = 8, BADGES = 4, GOALS = 3, PLACES = 3, WANTED = 4

async function settled<T>(part: string, work: Promise<T>): Promise<T | null> {
  try { return await work } catch (error) { logStatisticsError(`profile card, ${part}`, error); return null }
}

export async function readProfileCardSource(db: SupabaseClient, userId: string, now: Date = new Date()): Promise<ProfileCardSource> {
  const on = await askMyFeatures(db)
  // Without an answer nothing is drawn that might be off.
  if (!on) throw new Error('Could not ask what is on')
  const whileOn = <T>(feature: AvailableFeature, part: string, read: () => Promise<T>): Promise<T | null> => (on[feature] === 'off' ? Promise.resolve(null) : settled(part, read()))
  const facts = readAttendedFacts(db, userId, now)
  const shows = settled('shows', facts)
  const [profile, attended, fame, badges, goals, wanted] = await Promise.all([
    db.from('profiles').select('display_name, username, avatar_url').eq('id', userId).maybeSingle(),
    shows,
    whileOn('top_picks', 'Hall of Fame', () => readMemberHallOfFame(db, userId, now)),
    whileOn('badges', 'badges', () => readMemberBadges(db, userId)),
    whileOn('goals', 'goals', () => readGoalRows(db, userId).then((rows) => readGoals(db, userId, now, rows.filter((goal) => periodState(goal, appDay(now)) === 'active'), facts))),
    whileOn('bucket_list', 'bucket list', () => readBucketList(db, userId)),
  ])
  if (profile.error || !profile.data) throw new Error('Could not load the profile', { cause: profile.error })
  const favorites = fame?.concerts.map(({ show }) => show) ?? []
  const passport = on.passport === 'off' ? null : attended && buildPassport(attended)
  return {
    member: { displayName: profile.data.display_name as string, username: (profile.data.username as string | null) ?? null, avatarUrl: trustedAvatarUrl(profile.data.avatar_url as string | null) },
    figures: attended && lifetimeFigures(attended),
    shows: favorites.length > 0
      ? { favorites: true, list: favorites.map(({ id, title, poster_url }) => ({ id, title, poster_url })) }
      : { favorites: false, list: (attended ?? []).slice(-SHOWS).reverse().flatMap(({ id, show }) => (show ? [{ id, title: show.title, poster_url: show.poster_url ?? null }] : [])) },
    artists: seenMost(attended ?? []),
    badges: badges && { names: badgeNames(badges), total: badges.length },
    passport: passport && {
      venues: passport.totals.venues, cities: passport.totals.cities, countries: passport.totals.countries,
      places: passport.groups.flatMap(({ country }) => (country ? [countryName(country) ?? country] : [])).slice(0, PLACES),
    },
    goals: (goals ?? []).filter((goal) => !goal.reached).slice(0, GOALS).map((goal) => ({ label: goalTitle(goal, goal.artist_name), current: goal.current, target: goal.target })),
    bucketList: (wanted?.entries ?? []).filter((entry) => !entry.completed_at).slice(0, WANTED).map((entry) => entry.artist_name),
  }
}

/** The badges the community profile puts first, then the latest others. A secret one is never named: the picture leaves the app. */
function badgeNames(entries: Awaited<ReturnType<typeof readMemberBadges>>): string[] {
  const { featured, more } = featuredEntries(entries.filter((entry) => !entry.secret))
  return [...featured, ...more].slice(0, BADGES).map((entry) => entry.name)
}

/** The artists the member saw at most shows, by their own artist selections; ties by name. */
function seenMost(facts: readonly AttendedFact[]): ProfileCardSource['artists'] {
  const seen = new Map<string, { name: string; times: number }>()
  for (const { key, name } of facts.flatMap((fact) => fact.people ?? [])) seen.set(key, { name, times: (seen.get(key)?.times ?? 0) + 1 })
  return [...seen.values()].sort((a, b) => b.times - a.times || a.name.localeCompare(b.name)).slice(0, ARTISTS)
}
