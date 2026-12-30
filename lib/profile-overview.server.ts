import type { SupabaseClient } from '@supabase/supabase-js'
import { artworkKeyOf, collectionTotals, recentAwards, secretArtworkOf } from '@/lib/achievements/present'
import { readBucketList } from '@/lib/bucket-list.server'
import { dashboardAwards, fetchEarnedBadges, fetchSecretBadgeRows } from '@/lib/dashboard/queries'
import { ALL_OFF, type AvailableFeature } from '@/lib/feature-access'
import { askMyFeatures } from '@/lib/feature-access.server'
import { exploreAvailable } from '@/lib/explore/load'
import { readAttendedFacts, readGoalRows, readGoals } from '@/lib/goals.server'
import { countCards } from '@/lib/journal/server/cards.server'
import { buildPassport } from '@/lib/passport'
import { appYear } from '@/lib/show-calendar'
import { bucketSummary, goalsSummary, lifetimeFigures, recapYear, type ProfileOverview, type ProfileSummaries } from '@/lib/profile-overview'
import { countCreations } from '@/lib/studio/server/creations.server'
import { logStatisticsError, readAll } from '@/lib/statistics-read'

/**
 * The member's own Profile page (FT-0374), read on their own session: row-level security keeps goals, the bucket list and merch
 * private, and nothing here uses an elevated client. Every section reuses the reader its own page or Home already has, and the
 * attended shows are read once for the lifetime figures, the Passport, the goals and the Recap. Badges are only read: opening
 * the Profile never evaluates or acknowledges one. A section that fails is null and does not take the others with it.
 */
export async function readProfileOverview(db: SupabaseClient, userId: string, now: Date, withSections: boolean): Promise<ProfileOverview> {
  const facts = readAttendedFacts(db, userId, now)
  const figures = settled('figures', facts.then(lifetimeFigures))
  if (!withSections) return { figures: await figures, sections: null }
  const access = askMyFeatures(db).then((states) => states ?? ALL_OFF)
  // A section that is off for the member, or that nobody could ask about, is not read at all; its row is not there either.
  const whileOn = <T>(feature: AvailableFeature, read: () => Promise<T>) => access.then((states) => (states[feature] === 'off' ? null : read()))
  const [passport, badges, goals, bucketList, recap, merch, spending, journal, studio] = await Promise.all([
    settled('passport', whileOn('passport', () => facts.then((own) => { const { venues, cities } = buildPassport(own).totals; return { venues, cities } }))),
    settled('badges', whileOn('badges', () => readBadges(db, userId, access.then(({ explore }) => explore !== 'off')))),
    settled('goals', whileOn('goals', () => readGoalRows(db, userId).then((rows) => readGoals(db, userId, now, rows, facts)).then(goalsSummary))),
    settled('bucket list', whileOn('bucket_list', () => readBucketList(db, userId).then(bucketSummary))),
    settled('recap', whileOn('recap', () => facts.then((own) => readRecap(db, recapYear(own, now), now)))),
    settled('merch', whileOn('merch', () => readMerch(db, userId))),
    settled('spending', whileOn('spending', () => readSpending(db, userId))),
    settled('journal', whileOn('journal', async () => ({ cards: await countCards(db, userId) }))),
    settled('studio', access.then(async ({ studio, ticket_stubs, dream_festivals }) => {
      if (studio === 'off') return null
      const { stubs, festivals } = await countCreations(db, userId)
      return { stubs: ticket_stubs === 'off' ? 0 : stubs, festivals: dream_festivals === 'off' ? 0 : festivals }
    })),
  ])
  return { figures: await figures, sections: { passport, badges, goals, bucketList, recap, merch, spending, journal, studio } }
}

async function settled<T>(section: string, work: Promise<T>): Promise<T | null> {
  try { return await work } catch (error) {
    logStatisticsError(`profile overview, ${section}`, error)
    return null
  }
}

async function readBadges(db: SupabaseClient, userId: string, explore: Promise<boolean>): Promise<ProfileSummaries['badges']> {
  const [rows, exploreEnabled] = await Promise.all([fetchEarnedBadges(db, userId), exploreAvailable(false) ? explore : false])
  const awards = dashboardAwards(rows, await fetchSecretBadgeRows(db, userId, rows))
  // The same total as the Badges page: an achievement nobody can earn while Explore is off is not counted.
  const { discovered, conceptTotal } = collectionTotals(awards, !exploreEnabled)
  const [latest] = recentAwards(awards, 1)
  return {
    discovered, total: conceptTotal,
    latest: latest ? { name: latest.name, artKey: artworkKeyOf(latest), secret: Boolean(latest.secret), artwork: secretArtworkOf(latest) } : null,
  }
}

async function readRecap(db: SupabaseClient, own: ReturnType<typeof recapYear>, now: Date): Promise<ProfileSummaries['recap']> {
  if (!own) return { year: appYear(now), current: true, shows: 0, image: null }
  const { topArtistId, ...figures } = own
  if (!topArtistId) return { ...figures, image: null }
  // The picture is decoration: without it the row keeps its figure.
  const { data } = await db.from('artists').select('image_url').eq('id', topArtistId).maybeSingle()
  return { ...figures, image: (data as { image_url: string | null } | null)?.image_url ?? null }
}

/** How many items, and the newest one's first photo. No price is read. */
async function readMerch(db: SupabaseClient, userId: string): Promise<ProfileSummaries['merch']> {
  const { data, count, error } = await db.from('merch_items').select('id, merch_item_images(image_url, display_order)', { count: 'exact' })
    .eq('user_id', userId).order('created_at', { ascending: false }).limit(1)
  if (error || count === null) throw new Error('Could not count the merchandise', { cause: error })
  const photos = (data as unknown as Array<{ merch_item_images: Array<{ image_url: string; display_order: number }> }>)[0]?.merch_item_images ?? []
  return { items: count, image: [...photos].sort((a, b) => a.display_order - b.display_order)[0]?.image_url ?? null }
}

/** For how many shows and festivals something is recorded; no amount is read. A show in the recycling bin is not counted, as on the Spending page. */
async function readSpending(db: SupabaseClient, userId: string): Promise<ProfileSummaries['spending']> {
  const [shows, festivals] = await Promise.all([
    readAll<{ id: string; show_id: string }>((from, to) => db.from('show_costs').select('id, show_id, show:shows!inner(id)', { count: 'exact' }).eq('user_id', userId).order('id').range(from, to), (row) => row.id),
    readAll<{ id: string; series_id: string }>((from, to) => db.from('festival_costs').select('id, series_id', { count: 'exact' }).eq('user_id', userId).order('id').range(from, to), (row) => row.id),
  ])
  return { shows: new Set(shows.map((row) => row.show_id)).size, festivals: new Set(festivals.map((row) => row.series_id)).size }
}
