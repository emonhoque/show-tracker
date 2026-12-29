import 'server-only'
import { dashboardAwards, fetchEarnedBadges, fetchSecretBadgeRows } from '@/lib/dashboard/queries'
import { readGoals } from '@/lib/goals.server'
import { goalTitle, periodLabel } from '@/lib/goals'
import { editionDates, HALL_CATEGORIES, HALL_CATEGORY_LABELS, HIDDEN_NOTES, LIVE_CATEGORIES, type HallEntry, type HallHidden } from '@/lib/hall-of-fame'
import { readHallOfFameEditor } from '@/lib/hall-of-fame.server'
import { buildPassport } from '@/lib/passport'
import { readOwn, type ReadSection } from '@/lib/personal-export/own.server'
import { appYear } from '@/lib/show-calendar'
import { showdownItem } from '@/lib/showdown/items'
import { readState } from '@/lib/showdown/state'

type Listed = { artist_id: string; artist: { artist_name: string } | null }

/** One choice of the Top Picks in words: a hidden one as it read, with why it is hidden. */
const favorite = (entry: HallEntry | HallHidden) => entry.kind === 'hidden' ? { choice: entry.text, when: null, hidden: HIDDEN_NOTES[entry.reason] }
  : !('show' in entry) && entry.kind !== 'festival' ? { choice: entry.name, when: entry.by, hidden: null }
  : { choice: showdownItem(entry).title, when: entry.kind === 'festival' ? editionDates(entry).text : showdownItem(entry).detail, hidden: null }

const ANSWER = { first: 'The first', second: 'The second', tie: 'Too close to call' }

/** Badges, Passport, goals, bucket list, Top Picks and the answers of Help me choose, counted by the same rules as their pages. A secret badge appears only once it is earned. */
export const readCollectionsSection: ReadSection = async (own) => {
  const { db, userId, now, attended } = own
  const [awards, passport, goals, listed, earlier, fame, answers] = await Promise.all([
    fetchEarnedBadges(db, userId).then(async (rows) => dashboardAwards(rows, await fetchSecretBadgeRows(db, userId, rows))),
    attended.then(buildPassport),
    readGoals(db, userId, now, undefined, attended),
    readOwn<Listed & { alerts: boolean; created_at: string }>(own, 'artist_bucket_list', 'artist_id, alerts, created_at, artist:artists(artist_name)', ['artist_id']),
    readOwn<Listed & { id: string; listed_at: string; ended_at: string }>(own, 'artist_bucket_history', 'id, artist_id, listed_at, ended_at, artist:artists(artist_name)', ['id']),
    readHallOfFameEditor(db, userId, now),
    readOwn<{ user_id: string; showdown: unknown }>(own, 'member_preferences', 'user_id, showdown', ['user_id']),
  ])
  const compared = readState(answers[0]?.showdown)
  const names = new Map(LIVE_CATEGORIES.flatMap((category) => fame.candidates[category].map((entry) => showdownItem(entry))).map((item) => [item.key, `${item.title}, ${item.detail}`]))
  const nameOf = (key: string) => names.get(key) ?? 'No longer in your history'
  return {
    title: 'Collections',
    tables: [
      {
        key: 'badges', title: 'Badges', columns: [{ key: 'badge', label: 'Badge' }, { key: 'about', label: 'For' }, { key: 'year', label: 'Year' }, { key: 'secret', label: 'Secret' }, { key: 'achieved_on', label: 'Achieved' }, { key: 'recorded_at', label: 'Recorded', kind: 'moment' }],
        rows: [...awards].sort((a, b) => a.recordedAt.localeCompare(b.recordedAt)).map((award) => ({ badge: award.name, about: award.description, year: award.scopeYear, secret: Boolean(award.secret), achieved_on: award.achievedOn, recorded_at: award.recordedAt })),
      },
      {
        key: 'passport', title: 'Passport stamps', columns: [{ key: 'venue', label: 'Venue' }, { key: 'city', label: 'City' }, { key: 'region', label: 'Region' }, { key: 'country', label: 'Country' }, { key: 'first_visit', label: 'First visit' }, { key: 'visits', label: 'Visits' }],
        rows: passport.groups.flatMap(({ country, regions }) => regions.flatMap(({ region, cities }) => cities.flatMap((city) => city.venues.map((venue) => ({
          venue: venue.name, city: city.name, region, country, first_visit: venue.shows[0]?.day ?? venue.first, visits: venue.visits }))))),
      },
      {
        key: 'goals', title: 'Goals', columns: [{ key: 'goal', label: 'Goal' }, { key: 'period', label: 'Period' }, { key: 'target', label: 'Target' }, { key: 'counted', label: 'So far' }, { key: 'reached', label: 'Reached' }, { key: 'created_at', label: 'Added', kind: 'moment' }],
        rows: goals.map((goal) => ({ goal: goalTitle(goal, goal.artist_name), period: goal.period_kind === 'year' ? goal.period_start!.slice(0, 4) : periodLabel(goal, appYear(now)), target: goal.target, counted: goal.current, reached: goal.reached, created_at: goal.created_at })),
      },
      {
        key: 'bucket_list', title: 'Bucket list', columns: [{ key: 'artist_id', label: 'Artist id', id: true }, { key: 'artist', label: 'Artist' }, { key: 'added_at', label: 'Added', kind: 'moment' }, { key: 'ended_at', label: 'Until', kind: 'moment' }, { key: 'alerts', label: 'Alerts' }],
        rows: [
          ...earlier.map((row) => ({ artist_id: row.artist_id, artist: row.artist?.artist_name ?? null, added_at: row.listed_at, ended_at: row.ended_at, alerts: null })),
          ...listed.map((row) => ({ artist_id: row.artist_id, artist: row.artist?.artist_name ?? null, added_at: row.created_at, ended_at: null, alerts: row.alerts })),
        ].sort((a, b) => a.added_at.localeCompare(b.added_at)),
      },
      {
        key: 'hall_of_fame', title: 'Top Picks', columns: [{ key: 'list', label: 'List' }, { key: 'place', label: 'Place' }, { key: 'choice', label: 'Choice' }, { key: 'when', label: 'Where and when, or by whom' }, { key: 'hidden', label: 'Hidden because' }],
        rows: HALL_CATEGORIES.flatMap((category) => fame.draft[category].map((entry, index) => ({ list: HALL_CATEGORY_LABELS[category].title, place: index + 1, ...favorite(entry) }))),
      },
      {
        key: 'help_me_choose', title: 'Help me choose', columns: [{ key: 'list', label: 'List' }, { key: 'first', label: 'First' }, { key: 'second', label: 'Second' }, { key: 'answer', label: 'You chose' }],
        rows: LIVE_CATEGORIES.flatMap((category) => (compared[category]?.answers ?? []).map(({ first, second, outcome }) => ({ list: HALL_CATEGORY_LABELS[category].title, first: nameOf(first), second: nameOf(second), answer: ANSWER[outcome] }))),
      },
    ],
  }
}
