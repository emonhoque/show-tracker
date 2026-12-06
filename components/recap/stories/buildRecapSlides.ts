import type { RecapData } from '@/lib/recap-stats'
import type { StoryRecap, StorySlide, StoryTone } from './types'
import {
  getIntroCopy,
  getTotalShowsCopy,
  getMonthlyAvgCopy,
  getBusiestMonthCopy,
  getTopVenueCopy,
  getMonthlyChartCopy,
  getTopArtistsCopy,
  getArtistBadge,
  getComparisonCopy,
  getOutroCopy,
  generateCopySummary,
  ordinal,
} from './recapCopy'

/** Badges that describe spending: never placed on a story slide, even the member's own (DEC-143, B-59). */
const FINANCIAL_BADGES = new Set(['merch_big_spender', 'merch_whale'])

const MONTH_LABELS = ['J', 'F', 'M', 'A', 'M', 'J', 'J', 'A', 'S', 'O', 'N', 'D']
const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']

/**
 * The story's view of a Recap: the member's own figures only, with their own unlocked badges for the year. `viewerId`
 * marks the member in the community comparison (by account, never by display name).
 */
export function toStoryRecap(
  recap: RecapData,
  viewer: { id: string; displayName: string },
  badges: ReadonlyArray<{ key: string; name: string; description: string }> = [],
): StoryRecap {
  const { personal, community } = recap
  return {
    year: recap.year,
    userName: viewer.displayName,
    totalShows: personal.totalShows,
    avgPerMonth: personal.avgPerMonth,
    monthlyCounts: personal.monthlyCounts,
    busiestMonth: personal.busiestMonth ? { month: personal.busiestMonth.month, count: personal.busiestMonth.count } : null,
    topVenue: personal.venues.topVenue
      ? { name: personal.venues.topVenue.name, city: personal.venues.topVenue.city, count: personal.venues.topVenue.count, imageUrl: personal.venues.topVenue.imageUrl }
      : null,
    topVenues: personal.venues.top.map((venue) => ({ key: venue.key, name: venue.name, city: venue.city, count: venue.count })),
    topArtists: personal.artists.top.map((artist) => ({ key: artist.key, name: artist.name, count: artist.count, imageUrl: artist.imageUrl })),
    uniqueArtists: personal.artists.unique.confirmed,
    unresolvedArtistNames: personal.artists.unique.unresolvedNames,
    rank: personal.rank,
    leaderboard: community.leaderboard.map((entry) => ({
      key: entry.key,
      displayName: entry.displayName,
      totalShows: entry.totalShows,
      rank: entry.rank,
      isCurrentUser: entry.key === viewer.id,
    })),
    badges: badges.filter((badge) => !FINANCIAL_BADGES.has(badge.key)).map(({ key, name, description }) => ({ key, name, description })),
  }
}

/**
 * The slides, in order. Optional slides appear only with data behind them, so a short year still plays cleanly:
 * intro, total, monthly average, busiest month, month chart, top artists, top venue, favourite venues, badges,
 * community comparison, outro.
 */
export function buildRecapSlides(recap: StoryRecap): StorySlide[] {
  const slides: StorySlide[] = []
  const tone = (): StoryTone => ((slides.length % 5) + 1) as StoryTone
  const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`

  const intro = getIntroCopy(recap.totalShows, recap.year)
  slides.push({
    id: 'intro', kind: 'intro', tone: tone(), icon: 'sparkles',
    title: intro.title, headline: intro.headline, subtext: intro.subtext,
    srText: `${intro.title}. ${intro.headline}.`,
  })

  const total = getTotalShowsCopy(recap.totalShows)
  slides.push({
    id: 'total-shows', kind: 'stat', tone: tone(), icon: 'ticket',
    title: total.title, headline: total.headline, subtext: total.subtext,
    srText: `You went to ${plural(recap.totalShows, 'show')} in ${recap.year}. ${total.subtext}.`,
  })

  const average = getMonthlyAvgCopy(recap.avgPerMonth)
  slides.push({
    id: 'avg-per-month', kind: 'stat', tone: tone(), icon: 'calendar',
    title: average.title, headline: average.headline, subtext: average.subtext,
    srText: `${average.headline} shows a month on average. ${average.subtext}.`,
  })

  if (recap.busiestMonth) {
    const busiest = getBusiestMonthCopy(recap.busiestMonth.month, recap.busiestMonth.count)
    slides.push({
      id: 'busiest-month', kind: 'stat', tone: tone(), icon: 'flame',
      title: busiest.title, headline: busiest.headline, subtext: `${plural(recap.busiestMonth.count, 'show')} · ${busiest.subtext}`,
      srText: `Your busiest month was ${recap.busiestMonth.month}, with ${plural(recap.busiestMonth.count, 'show')}.`,
    })
  }

  if (recap.monthlyCounts.some((count) => count > 0)) {
    const chart = getMonthlyChartCopy(recap.monthlyCounts, recap.busiestMonth?.month ?? '')
    slides.push({
      id: 'monthly-trend', kind: 'chart', tone: tone(), durationMs: 8000,
      title: chart.title, subtext: chart.subtext,
      data: recap.monthlyCounts.map((value, index) => ({ label: MONTH_LABELS[index], name: MONTH_NAMES[index], value })),
      srText: `Shows by month: ${recap.monthlyCounts.map((value, index) => `${MONTH_NAMES[index]} ${value}`).join(', ')}.`,
    })
  }

  if (recap.topArtists.length > 0) {
    const top = recap.topArtists.slice(0, 3)
    const seen = recap.uniqueArtists > 0 ? `${plural(recap.uniqueArtists, 'artist')} seen` : undefined
    slides.push({
      id: 'top-artists', kind: 'list', tone: tone(), icon: 'mic', durationMs: 8000,
      title: getTopArtistsCopy().title,
      subtext: seen,
      items: top.map((artist, index) => ({
        key: artist.key,
        label: artist.name,
        value: plural(artist.count, 'show'),
        badge: getArtistBadge(artist.count, index === 0),
        imageUrl: artist.imageUrl,
      })),
      srText: `Your top artists: ${top.map((artist) => `${artist.name}, ${plural(artist.count, 'show')}`).join('; ')}.${seen ? ` ${seen}.` : ''}`,
    })
  }

  if (recap.topVenue) {
    const venue = getTopVenueCopy(recap.topVenue.name, recap.topVenue.count)
    slides.push({
      id: 'top-venue', kind: 'stat', tone: tone(), icon: 'map-pin', imageUrl: recap.topVenue.imageUrl,
      title: venue.title, headline: venue.headline,
      subtext: `${plural(recap.topVenue.count, 'visit')} · ${venue.subtext}`,
      srText: `Your top venue was ${recap.topVenue.name}${recap.topVenue.city ? ` in ${recap.topVenue.city}` : ''}, with ${plural(recap.topVenue.count, 'visit')}.`,
    })
  }

  if (recap.topVenues.length > 1) {
    const top = recap.topVenues.slice(0, 3)
    slides.push({
      id: 'top-venues', kind: 'list', tone: tone(), icon: 'map-pin', durationMs: 7000,
      title: 'Favorite Venues',
      items: top.map((venue, index) => ({
        key: venue.key, label: venue.name, detail: venue.city ?? undefined,
        value: plural(venue.count, 'visit'), badge: index === 0 ? '#1' : undefined,
      })),
      srText: `Your favorite venues: ${top.map((venue) => `${venue.name}, ${plural(venue.count, 'visit')}`).join('; ')}.`,
    })
  }

  if (recap.badges.length > 0) {
    const shown = recap.badges.slice(0, 3)
    const more = recap.badges.length - shown.length
    slides.push({
      id: 'badges', kind: 'list', tone: tone(), icon: 'award', durationMs: 7000,
      title: 'Badges Earned',
      subtext: more > 0 ? `and ${more} more this year` : `${plural(recap.badges.length, 'badge')} this year`,
      // Badge artwork may live on any configured host, so slides use the award icon rather than load it.
      items: shown.map((badge) => ({ key: badge.key, label: badge.name, value: badge.description, icon: 'award' as const })),
      srText: `You earned ${plural(recap.badges.length, 'badge')} in ${recap.year}: ${recap.badges.map((badge) => badge.name).join(', ')}.`,
    })
  }

  const me = recap.leaderboard.find((entry) => entry.isCurrentUser)
  if (me && recap.rank && recap.leaderboard.length > 1) {
    const top = recap.leaderboard.slice(0, 5)
    const entries = top.some((entry) => entry.isCurrentUser) ? top : [...top.slice(0, 4), me]
    const comparison = getComparisonCopy(recap.rank.position, recap.rank.total)
    slides.push({
      id: 'comparison', kind: 'comparison', tone: tone(), durationMs: 8000,
      title: comparison.title, subtext: comparison.subtext,
      entries: entries.map((entry) => ({ key: entry.key, name: entry.displayName, shows: entry.totalShows, rank: entry.rank, isCurrentUser: entry.isCurrentUser })),
      srText: `You ranked ${ordinal(recap.rank.position)} of ${recap.rank.total} attendees, with ${plural(recap.totalShows, 'show')}.`,
    })
  }

  const outro = getOutroCopy(recap.year, recap.totalShows)
  slides.push({
    id: 'outro', kind: 'outro', tone: tone(), icon: 'trophy', durationMs: 10000,
    title: outro.title, headline: outro.headline, subtext: outro.subtext,
    srText: `${outro.title}. ${outro.headline}. Copy or share your recap summary.`,
  })

  return slides
}

/** The shareable text summary (attendance only, never an amount). */
export function formatRecapSummary(recap: StoryRecap): string {
  return generateCopySummary(recap)
}
