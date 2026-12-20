import { formatInTimeZone } from 'date-fns-tz'
import { isLifetime, type AnyRecap } from '@/lib/recap-stats'
import { SHOW_TIME_ZONE } from '@/lib/show-calendar'
import { FINANCIAL_KEYS } from '@/lib/achievements/visibility'
import { DEFINITIONS } from '@/lib/achievements/catalogue'
import { collectionTotals, profileEntries, type Award } from '@/lib/achievements/present'
import type { StoryBadge, StoryRecap, StorySlide, StoryTone } from './types'
import {
  getIntroCopy,
  getTotalShowsCopy,
  getMonthlyAvgCopy,
  getBusiestMonthCopy,
  getTopVenueCopy,
  getMonthlyChartCopy,
  describeEqualMonthRun,
  getTopArtistsCopy,
  getArtistBadge,
  getComparisonCopy,
  getOutroCopy,
  generateCopySummary,
  ordinal,
} from './recapCopy'


/** Rows the story lists and keeps from each ranking. */
const STORY_LIST = 5
/** Medals on the badge slide. The full year still supplies the award total. */
const STORY_BADGES = 9

function previewBadges(badges: readonly StoryBadge[]): StoryBadge[] {
  const highest = new Map<string, StoryBadge>()
  for (const badge of badges) {
    const tier = DEFINITIONS[badge.artworkKey]?.tier
    if (!tier) continue
    const current = highest.get(tier.track)
    if (!current || tier.tier > DEFINITIONS[current.artworkKey].tier!.tier) highest.set(tier.track, badge)
  }
  const groups: Record<string, StoryBadge[]> = {
    milestone: [...highest.values()].sort((a, b) => DEFINITIONS[b.artworkKey].tier!.tier - DEFINITIONS[a.artworkKey].tier!.tier),
    experiences: [], secret: [], festivals: [], artists: [], exploration: [], community: [], collection: [], other: [],
  }
  for (const badge of badges) {
    const definition = DEFINITIONS[badge.artworkKey]
    if (definition?.tier) continue
    const group = badge.secret ? 'secret' : definition?.category ?? 'other'
    const items = groups[group] ?? groups.other
    items.push(badge)
  }

  // Give each represented group a turn. Additional secrets fill any remaining seats once regular choices run out.
  const shown: StoryBadge[] = []
  const represented = Object.entries(groups)
  for (let round = 0; shown.length < STORY_BADGES; round++) {
    const order = round === 1 ? [['secret', groups.secret] as const, ...represented.filter(([group]) => group !== 'secret')] : represented
    const next = order.flatMap(([group, items]) => {
      const badge = items[round]
      return badge && (group !== 'secret' || round < 2) ? [badge] : []
    })
    if (!next.length) break
    shown.push(...next.slice(0, STORY_BADGES - shown.length))
  }
  return [...shown, ...groups.secret.slice(2)].slice(0, STORY_BADGES)
}

const MONTH_LABELS = ['J', 'F', 'M', 'A', 'M', 'J', 'J', 'A', 'S', 'O', 'N', 'D']
/**
 * " · tied with December" (or "December and March"), naming up to two other months on the same count; more are
 * counted. The earliest month stays the one named first (DEC-150, MAINT-14 §5.2); FC-048 (QA-008) names the others.
 */
function monthTie(busiest: NonNullable<StoryRecap['busiestMonth']>, count: (n: number, word: string) => string) {
  if (busiest.tiedWith <= 0) return ''
  const names = busiest.tiedMonths
  if (names.length === busiest.tiedWith && names.length <= 2) return ` · tied with ${names.join(' and ')}`
  return ` · tied with ${count(busiest.tiedWith, 'other month')}`
}

const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']

const isAward = (item: unknown): item is Award => Boolean(item && typeof item === 'object' && 'scopeYear' in item)

type BadgeInput = Award | (Pick<StoryBadge, 'key' | 'name' | 'description'> & Partial<StoryBadge>)

function toStoryBadge({ key, name, description, secret, artworkKey, secretArtwork }: Pick<StoryBadge, 'key' | 'name' | 'description'> & Partial<StoryBadge>): StoryBadge {
  return {
    key, name, description, secret: secret === true, artworkKey: artworkKey ?? key.split('|')[0],
    ...(secret && secretArtwork ? { secretArtwork } : {}),
  }
}

function buildCollectionPreview(badgesOrAwards: readonly BadgeInput[]): NonNullable<StoryRecap['collection']> {
  if (badgesOrAwards.some(isAward)) {
    const shareable = badgesOrAwards.filter(isAward).filter((award) => !FINANCIAL_KEYS.has(award.key))
    const entries = profileEntries(shareable)
    const totals = collectionTotals(shareable)
    const ordered = [...entries]
      .sort((a, b) => b.years.length - a.years.length || Number(b.secret) - Number(a.secret) || a.name.localeCompare(b.name))
      .slice(0, STORY_BADGES)
    return {
      awards: totals.awards,
      achievements: totals.discovered + totals.secretsDiscovered,
      items: ordered.map((entry) => ({
        key: entry.id,
        name: entry.years.length > 1 ? `${entry.name} ×${entry.years.length}` : entry.name,
        description: entry.description,
        secret: entry.secret,
        artworkKey: entry.artworkKey,
        ...(entry.secretArtwork ? { secretArtwork: entry.secretArtwork } : {}),
      })),
    }
  }
  const visible = (badgesOrAwards as ReadonlyArray<Pick<StoryBadge, 'key' | 'name' | 'description'> & Partial<StoryBadge>>)
    .filter((badge) => !FINANCIAL_KEYS.has(badge.key.split('|')[0]))
    .map(toStoryBadge)
  return { awards: visible.length, achievements: visible.length, items: visible.slice(0, STORY_BADGES) }
}

/**
 * The story's view of a Recap: the member's own figures only, with their own unlocked badges. `viewerId` marks the
 * member in the community comparison (by account, never by display name).
 */
export function toStoryRecap(
  recap: AnyRecap,
  viewer: { id: string; displayName: string },
  badges: readonly BadgeInput[] = [],
): StoryRecap {
  const { personal, community } = recap
  const shared = {
    userName: viewer.displayName,
    totalShows: personal.totalShows,
    topVenue: personal.venues.topVenue
      ? { name: personal.venues.topVenue.name, city: personal.venues.topVenue.city, count: personal.venues.topVenue.count, imageUrl: personal.venues.topVenue.imageUrl, tiedWith: personal.venues.topVenue.tiedWith }
      : null,
    topVenues: personal.venues.ranking.slice(0, STORY_LIST).map((venue) => ({
      key: venue.key, name: venue.name, city: venue.city, count: venue.count, imageUrl: venue.imageUrl,
      tied: personal.venues.ranking.filter((other) => other.count === venue.count).length > 1,
    })),
    topArtists: personal.artists.ranking.slice(0, STORY_LIST).map((artist) => ({
      key: artist.key, name: artist.disambiguation ? `${artist.name} (${artist.disambiguation})` : artist.name, count: artist.count, imageUrl: artist.imageUrl,
      tied: personal.artists.ranking.filter((other) => other.count === artist.count).length > 1,
    })),
    uniqueArtists: personal.artists.unique.total,
    sets: personal.sets?.sets ?? 0,
    uniqueVenues: personal.venues.unique.total,
    rank: personal.rank,
    leaderboard: community.leaderboard.map((entry) => ({
      key: entry.key,
      displayName: entry.displayName,
      totalShows: entry.totalShows,
      rank: entry.rank,
      isCurrentUser: entry.key === viewer.id,
    })),
  }
  if (isLifetime(recap)) {
    const me = recap.personal
    const collection = buildCollectionPreview(badges)
    const firstMilestone = me.milestones[0]
    return {
      ...shared,
      year: 'all',
      currentYear: recap.currentYear,
      complete: false,
      monthsCovered: 0,
      avgPerMonth: 0,
      monthlyCounts: [],
      busiestMonth: me.busiestMonth
        ? {
            month: `${MONTH_NAMES[me.busiestMonth.monthIndex]} ${me.busiestMonth.year}`, count: me.busiestMonth.count,
            tiedWith: me.busiestMonth.ties.length, tiedMonths: me.busiestMonth.ties.map((tie) => `${MONTH_NAMES[tie.monthIndex]} ${tie.year}`),
          }
        : null,
      badges: collection.items,
      firstShow: me.firstShow
        ? {
            title: me.firstShow.title,
            venue: firstMilestone?.venue ?? '',
            dateTime: me.firstShow.dateTime,
            poster: firstMilestone?.poster ?? null,
          }
        : null,
      milestones: me.milestones,
      years: me.years,
      activeYears: me.activeYears,
      busiestYear: me.busiestYear,
      lifetimeBusiestMonth: me.busiestMonth,
      equalMonthRun: me.equalMonthRun,
      collection,
    }
  }
  const me = recap.personal
  const simpleBadges = (badges as ReadonlyArray<Pick<StoryBadge, 'key' | 'name' | 'description'> & Partial<StoryBadge>>)
  return {
    ...shared,
    year: recap.year,
    complete: recap.complete,
    monthsCovered: recap.monthsCovered,
    avgPerMonth: me.avgPerMonth,
    monthlyCounts: me.monthlyCounts,
    busiestMonth: me.busiestMonth
      ? {
          month: me.busiestMonth.month, count: me.busiestMonth.count, tiedWith: me.busiestMonth.tiedWith,
          tiedMonths: me.monthlyCounts.flatMap((count, index) => count === me.busiestMonth!.count && index !== me.busiestMonth!.monthIndex ? [MONTH_NAMES[index]] : []),
        }
      : null,
    equalMonthRun: me.equalMonthRun,
    // Badges that describe spending never reach a story slide, even the member's own (DEC-143, B-59, M12-D4).
    badges: simpleBadges.filter((badge) => !FINANCIAL_KEYS.has(badge.key.split('|')[0])).map(toStoryBadge),
  }
}

const fullDate = (iso: string) => formatInTimeZone(iso, SHOW_TIME_ZONE, 'MMMM d, yyyy')
const monthYear = (iso: string) => formatInTimeZone(iso, SHOW_TIME_ZONE, 'MMMM yyyy')

function buildLifetimeSlides(recap: StoryRecap): StorySlide[] {
  const slides: StorySlide[] = []
  const tone = (): StoryTone => ((slides.length % 5) + 1) as StoryTone
  const countWord = (n: number, word: string) => `${n.toLocaleString('en-US')} ${word}${n === 1 ? '' : 's'}`
  const since = recap.firstShow ? monthYear(recap.firstShow.dateTime) : ''
  const years = recap.years ?? []
  const activeYears = recap.activeYears ?? years.filter((y) => y.count > 0).length

  slides.push({
    id: 'intro', kind: 'intro', tone: tone(), year: 'All time', wordFigure: true, name: recap.userName,
    title: 'Your concert journey', headline: since ? `Since ${since}` : 'Your story so far',
    subtext: 'Tap through your recorded shows so far',
    srText: `Your concert journey, all time.${since ? ` Since ${since}.` : ''}`,
  })

  const reach = [recap.uniqueArtists > 0 ? countWord(recap.uniqueArtists, 'artist') : '', recap.uniqueVenues > 0 ? countWord(recap.uniqueVenues, 'venue') : '']
    .filter(Boolean).join(' · ')
  slides.push({
    id: 'total-shows', kind: 'stat', tone: tone(), icon: 'ticket',
    title: 'Shows attended', headline: recap.totalShows.toLocaleString('en-US'), unit: recap.totalShows === 1 ? 'show' : 'shows',
    subtext: `${reach}${years.length > 1 ? `${reach ? '. ' : ''}Shows in ${countWord(activeYears, 'year')}` : ''}${reach || years.length > 1 ? '.' : ''}`,
    art: recap.topArtists.flatMap((artist) => (artist.imageUrl ? [artist.imageUrl] : [])).slice(0, 5),
    srText: `You have been to ${countWord(recap.totalShows, 'show')}${reach ? `: ${reach}` : ''}.`,
  })

  if (recap.firstShow) {
    slides.push({
      id: 'first-show', kind: 'spotlight', tone: tone(), icon: 'sparkles', round: false, frame: 'flyer',
      imageUrl: recap.firstShow.poster,
      title: recap.totalShows === 1 ? 'Your recorded show' : 'Your first recorded show',
      name: recap.firstShow.title, detail: recap.firstShow.venue || undefined, value: fullDate(recap.firstShow.dateTime),
      srText: `Your first recorded show was ${recap.firstShow.title} on ${fullDate(recap.firstShow.dateTime)}.`,
    })
  }

  const later = (recap.milestones ?? []).slice(1).slice(-5)
  if (later.length > 0) {
    slides.push({
      id: 'milestones', kind: 'list', tone: tone(), icon: 'flame', durationMs: 8000,
      title: 'Milestone shows', subtext: 'In the order you attended them',
      items: later.map((m) => ({ key: String(m.n), label: m.show.title, detail: fullDate(m.show.dateTime), value: ordinal(m.n), imageUrl: m.poster, icon: 'ticket' as const })),
      srText: `Milestone shows: ${later.map((m) => `${ordinal(m.n)}, ${m.show.title}`).join('; ')}.`,
    })
  }

  if (years.length > 1 && recap.totalShows >= 3 && recap.busiestYear) {
    const busiest = recap.busiestYear
    slides.push({
      id: 'years', kind: 'chart', tone: tone(), durationMs: 8000, byYear: true,
      title: 'Your years in shows',
      subtext: busiest.ties.length > 0
        ? `${[busiest.year, ...busiest.ties].join(' and ')} share the top spot`
        : `${busiest.year} is your biggest year${busiest.year === recap.currentYear ? ' so far' : ''}`,
      data: years.map((entry) => ({ label: `’${String(entry.year).slice(2)}`, name: String(entry.year), value: entry.count })),
      srText: `Shows by year: ${years.map((entry) => `${entry.year}${entry.year === recap.currentYear ? ' so far' : ''}: ${entry.count}`).join(', ')}.`,
    })
  }

  if (recap.totalShows > 1 && recap.busiestMonth && recap.busiestMonth.count > 1) {
    const tied = monthTie(recap.busiestMonth, countWord)
    slides.push({
      id: 'busiest-month', kind: 'stat', tone: tone(), icon: 'calendar',
      title: 'Busiest month', headline: recap.busiestMonth.month,
      subtext: `${countWord(recap.busiestMonth.count, 'show')}${tied}.`,
      srText: `Your busiest month was ${recap.busiestMonth.month}, with ${countWord(recap.busiestMonth.count, 'show')}${tied}.`,
    })
  }

  if (recap.equalMonthRun) {
    const steady = describeEqualMonthRun(recap.equalMonthRun, true)
    slides.push({
      id: 'steady-months', kind: 'stat', tone: tone(), icon: 'calendar',
      title: 'Steady months', headline: steady.figure,
      subtext: `${steady.length}, ${steady.range}${steady.others ? ` · ${steady.others}` : ''}.`,
      srText: `Your steadiest stretch was ${steady.sentence}${steady.others ? `, with ${steady.others}` : ''}.`,
    })
  }

  const leadArtist = recap.topArtists[0]
  if (leadArtist) {
    const tiedAtTop = leadArtist.tied
    slides.push({
      id: 'top-artist', kind: 'spotlight', tone: tone(), icon: 'mic', round: true, durationMs: 7000,
      title: tiedAtTop ? 'Tied for most seen' : 'Your most seen artist', name: leadArtist.name, imageUrl: leadArtist.imageUrl,
      value: countWord(leadArtist.count, 'show'), chip: getArtistBadge(leadArtist.count, true),
      srText: `Your most seen artist${tiedAtTop ? ', tied,' : ''} is ${leadArtist.name}, with ${countWord(leadArtist.count, 'show')}.`,
    })
  }

  if (recap.topArtists.length > 1) {
    const rest = recap.topArtists.slice(1, 5)
    slides.push({
      id: 'top-artists', kind: 'list', tone: tone(), icon: 'mic', durationMs: 8000,
      title: getTopArtistsCopy().title,
      subtext: recap.sets ? `${countWord(recap.sets, 'set')} from ${countWord(recap.uniqueArtists, 'artist')}` : countWord(recap.uniqueArtists, 'artist'),
      items: rest.map((artist) => ({ key: artist.key, label: artist.name, value: countWord(artist.count, 'show'), imageUrl: artist.imageUrl })),
      srText: `More top artists: ${rest.map((artist) => `${artist.name}, ${countWord(artist.count, 'show')}`).join('; ')}.`,
    })
  }

  if (recap.topVenue) {
    const venue = getTopVenueCopy(recap.topVenue.name, recap.topVenue.count)
    const tied = recap.topVenue.tiedWith > 0
    slides.push({
      id: 'top-venue', kind: 'spotlight', tone: tone(), icon: 'map-pin', round: false, imageUrl: recap.topVenue.imageUrl,
      title: tied ? 'Tied for top venue' : venue.title, name: recap.topVenue.name, detail: recap.topVenue.city ?? undefined,
      value: countWord(recap.topVenue.count, 'visit'), chip: venue.subtext,
      srText: `Your top venue${tied ? ', tied,' : ''} is ${recap.topVenue.name}${recap.topVenue.city ? ` in ${recap.topVenue.city}` : ''}, with ${countWord(recap.topVenue.count, 'visit')}.`,
    })
  }

  if (recap.topVenues.length > 1) {
    const top = recap.topVenues.slice(0, 4)
    slides.push({
      id: 'top-venues', kind: 'list', tone: tone(), icon: 'map-pin', durationMs: 7000,
      title: 'Favorite venues', subtext: `${countWord(recap.uniqueVenues, 'venue')} in all`,
      items: top.map((venue) => ({ key: venue.key, label: venue.name, detail: venue.city ?? undefined, value: countWord(venue.count, 'visit'), imageUrl: venue.imageUrl, icon: 'map-pin' as const })),
      srText: `Your favorite venues: ${top.map((venue) => `${venue.name}, ${countWord(venue.count, 'visit')}`).join('; ')}.`,
    })
  }

  const collection = recap.collection ?? { awards: recap.badges.length, achievements: recap.badges.length, items: recap.badges }
  if (collection.items.length > 0) {
    slides.push({
      id: 'badges', kind: 'badges', tone: tone(), durationMs: 7000,
      title: 'Your collection',
      subtext: `${countWord(collection.awards, 'badge')} across ${countWord(collection.achievements, 'achievement')}`,
      items: collection.items,
      srText: `Your collection holds ${countWord(collection.awards, 'badge')}.`,
    })
  }

  const me = recap.leaderboard.find((entry) => entry.isCurrentUser)
  if (me && recap.rank && recap.leaderboard.length > 1) {
    const top = recap.leaderboard.slice(0, 5)
    const entries = top.some((entry) => entry.isCurrentUser) ? top : [...top.slice(0, 4), me]
    const comparison = getComparisonCopy(recap.rank.position, recap.rank.total)
    const tied = recap.rank.tiedWith > 0
    slides.push({
      id: 'comparison', kind: 'comparison', tone: tone(), durationMs: 8000,
      title: comparison.title, headline: `${tied ? 'Tied ' : ''}${ordinal(recap.rank.position)}`,
      subtext: `of ${countWord(recap.rank.total, 'attendee')}, all time. ${comparison.subtext}`,
      entries: entries.map((entry) => ({ key: entry.key, name: entry.displayName, shows: entry.totalShows, rank: entry.rank, isCurrentUser: entry.isCurrentUser })),
      srText: `You ranked ${tied ? 'tied ' : ''}${ordinal(recap.rank.position)} of ${recap.rank.total} attendees, all time.`,
    })
  }

  const facts = [
    { label: 'Shows', value: String(recap.totalShows) },
    ...(recap.sets ? [{ label: 'Sets', value: String(recap.sets) }] : []),
    { label: 'Artists', value: String(recap.uniqueArtists) },
    { label: 'Venues', value: String(recap.uniqueVenues) },
    ...(recap.rank ? [{ label: 'Rank', value: `${recap.rank.tiedWith > 0 ? 'Tied ' : ''}${ordinal(recap.rank.position)}` }] : []),
    ...(leadArtist ? [{ label: 'Most seen', value: leadArtist.name }] : []),
    ...(recap.topVenue ? [{ label: 'Top venue', value: recap.topVenue.name }] : []),
    ...(activeYears > 1 && recap.busiestYear ? [{ label: 'Busiest year', value: String(recap.busiestYear.year) }] : []),
    ...(recap.equalMonthRun ? [{ label: 'Steady months', value: `${recap.equalMonthRun.showsPerMonth} a month for ${recap.equalMonthRun.months} months` }] : []),
    ...(years.length > 0 ? [{ label: 'Since', value: String(years[0].year) }] : []),
  ]
  slides.push({
    id: 'outro', kind: 'outro', tone: tone(), durationMs: 10000,
    title: 'The story so far',
    headline: recap.totalShows === 1 ? 'Night one is on record' : `${countWord(recap.totalShows, 'night')} and counting`,
    subtext: 'Share your recap',
    facts,
    srText: `The story so far. ${facts.map((fact) => `${fact.label}: ${fact.value}`).join('. ')}. Copy or share your recap summary.`,
  })

  return slides
}

/**
 * The slides, in narrative order: who and when (intro), how much (total, per month), when (busiest month, the month
 * chart), who (the top artist in the spotlight, then the rest), where (top venue, favourite venues), what you earned
 * (badges), where you stand (comparison) and the wrap-up card. Optional slides appear only with data behind them, so a
 * short year still plays cleanly.
 */
export function buildRecapSlides(recap: StoryRecap): StorySlide[] {
  if (recap.year === 'all') return buildLifetimeSlides(recap)
  const slides: StorySlide[] = []
  const tone = (): StoryTone => ((slides.length % 5) + 1) as StoryTone
  const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`
  const soFar = recap.complete ? '' : ' so far'

  const intro = getIntroCopy(recap.totalShows, recap.year)
  slides.push({
    id: 'intro', kind: 'intro', tone: tone(), year: recap.year, name: recap.userName,
    title: intro.title, headline: intro.headline, subtext: recap.complete ? intro.subtext : `${intro.subtext}, so far`,
    srText: `${intro.title}${soFar}. ${intro.headline}.`,
  })

  const total = getTotalShowsCopy(recap.totalShows)
  const reach = [recap.uniqueArtists > 0 ? plural(recap.uniqueArtists, 'artist') : '', recap.uniqueVenues > 0 ? plural(recap.uniqueVenues, 'venue') : '']
    .filter(Boolean).join(' · ')
  slides.push({
    id: 'total-shows', kind: 'stat', tone: tone(), icon: 'ticket',
    title: `Shows${soFar}`, headline: total.headline, unit: recap.totalShows === 1 ? 'show' : 'shows',
    subtext: reach ? `${reach}. ${total.subtext}` : total.subtext,
    art: recap.topArtists.flatMap((artist) => (artist.imageUrl ? [artist.imageUrl] : [])).slice(0, 5),
    srText: `You went to ${plural(recap.totalShows, 'show')} in ${recap.year}${soFar}${reach ? `: ${reach}` : ''}. ${total.subtext}.`,
  })

  const average = getMonthlyAvgCopy(recap.avgPerMonth)
  const peakCount = Math.max(0, ...recap.monthlyCounts)
  slides.push({
    id: 'avg-per-month', kind: 'stat', tone: tone(), icon: 'calendar',
    title: average.title, headline: average.headline, unit: 'a month',
    subtext: `Over ${plural(recap.monthsCovered, 'month')}${soFar}. ${average.subtext}`,
    months: recap.monthlyCounts.map((count, index) => ({
      label: MONTH_LABELS[index], active: count > 0, future: index >= recap.monthsCovered, peak: count > 0 && count === peakCount,
    })),
    srText: `${average.headline} shows a month on average over ${plural(recap.monthsCovered, 'month')}. ${average.subtext}.`,
  })

  if (recap.busiestMonth) {
    const busiest = getBusiestMonthCopy(recap.busiestMonth.month, recap.busiestMonth.count)
    const tied = monthTie(recap.busiestMonth, plural)
    slides.push({
      id: 'busiest-month', kind: 'stat', tone: tone(), icon: 'flame',
      title: busiest.title, headline: busiest.headline,
      subtext: `${plural(recap.busiestMonth.count, 'show')}${tied}. ${busiest.subtext}`,
      srText: `Your busiest month was ${recap.busiestMonth.month}, with ${plural(recap.busiestMonth.count, 'show')}${tied}.`,
    })
  }

  if (recap.monthlyCounts.some((count) => count > 0)) {
    const steady = recap.equalMonthRun ? describeEqualMonthRun(recap.equalMonthRun) : null
    const chart = getMonthlyChartCopy(recap.monthlyCounts.slice(0, recap.monthsCovered), recap.busiestMonth?.month ?? '', recap.busiestMonth?.tiedMonths ?? [],
      steady ? `${steady.figure} from ${steady.range}` : null)
    slides.push({
      id: 'monthly-trend', kind: 'chart', tone: tone(), durationMs: 8000,
      title: chart.title, subtext: chart.subtext,
      data: recap.monthlyCounts.map((value, index) => ({ label: MONTH_LABELS[index], name: MONTH_NAMES[index], value, future: index >= recap.monthsCovered })),
      srText: `Shows by month: ${recap.monthlyCounts.slice(0, recap.monthsCovered).map((value, index) => `${MONTH_NAMES[index]} ${value}`).join(', ')}.`,
    })
  }

  const leadArtist = recap.topArtists[0]
  if (leadArtist) {
    const tiedAtTop = leadArtist.tied
    slides.push({
      id: 'top-artist', kind: 'spotlight', tone: tone(), icon: 'mic', round: true, durationMs: 7000,
      title: tiedAtTop ? 'Tied for most seen' : 'Your most seen artist', name: leadArtist.name, imageUrl: leadArtist.imageUrl,
      value: plural(leadArtist.count, 'show'), chip: getArtistBadge(leadArtist.count, true),
      srText: `Your most seen artist${tiedAtTop ? ', tied,' : ''} was ${leadArtist.name}, with ${plural(leadArtist.count, 'show')}.`,
    })
  }

  if (recap.topArtists.length > 1) {
    const rest = recap.topArtists.slice(1, 5)
    slides.push({
      id: 'top-artists', kind: 'list', tone: tone(), icon: 'mic', durationMs: 8000,
      title: getTopArtistsCopy().title,
      subtext: recap.sets ? `${plural(recap.sets, 'set')} from ${plural(recap.uniqueArtists, 'artist')}` : plural(recap.uniqueArtists, 'artist'),
      items: rest.map((artist) => ({ key: artist.key, label: artist.name, value: plural(artist.count, 'show'), imageUrl: artist.imageUrl })),
      srText: `More top artists: ${rest.map((artist) => `${artist.name}, ${plural(artist.count, 'show')}`).join('; ')}.`,
    })
  }

  if (recap.topVenue) {
    const venue = getTopVenueCopy(recap.topVenue.name, recap.topVenue.count)
    const tied = recap.topVenue.tiedWith > 0
    slides.push({
      id: 'top-venue', kind: 'spotlight', tone: tone(), icon: 'map-pin', round: false, imageUrl: recap.topVenue.imageUrl,
      title: tied ? 'Tied for top venue' : venue.title, name: recap.topVenue.name, detail: recap.topVenue.city ?? undefined,
      value: plural(recap.topVenue.count, 'visit'), chip: venue.subtext,
      srText: `Your top venue${tied ? ', tied,' : ''} was ${recap.topVenue.name}${recap.topVenue.city ? ` in ${recap.topVenue.city}` : ''}, with ${plural(recap.topVenue.count, 'visit')}.`,
    })
  }

  if (recap.topVenues.length > 1) {
    const top = recap.topVenues.slice(0, 4)
    slides.push({
      id: 'top-venues', kind: 'list', tone: tone(), icon: 'map-pin', durationMs: 7000,
      title: 'Favorite venues', subtext: `${plural(recap.uniqueVenues, 'venue')} this year`,
      items: top.map((venue) => ({ key: venue.key, label: venue.name, detail: venue.city ?? undefined, value: plural(venue.count, 'visit'), imageUrl: venue.imageUrl, icon: 'map-pin' as const })),
      srText: `Your favorite venues: ${top.map((venue) => `${venue.name}, ${plural(venue.count, 'visit')}`).join('; ')}.`,
    })
  }

  if (recap.badges.length > 0) {
    const shown = previewBadges(recap.badges)
    const more = recap.badges.length - shown.length
    slides.push({
      id: 'badges', kind: 'badges', tone: tone(), durationMs: 7000,
      title: 'Badges earned',
      subtext: more > 0 ? `${plural(recap.badges.length, 'badge')} this year, ${more} more in your Badges` : `${plural(recap.badges.length, 'badge')} this year`,
      items: shown,
      srText: `You earned ${plural(recap.badges.length, 'badge')} in ${recap.year}: ${recap.badges.map((badge) => badge.name).join(', ')}.`,
    })
  }

  const me = recap.leaderboard.find((entry) => entry.isCurrentUser)
  if (me && recap.rank && recap.leaderboard.length > 1) {
    const top = recap.leaderboard.slice(0, 5)
    const entries = top.some((entry) => entry.isCurrentUser) ? top : [...top.slice(0, 4), me]
    const comparison = getComparisonCopy(recap.rank.position, recap.rank.total)
    const tied = recap.rank.tiedWith > 0
    slides.push({
      id: 'comparison', kind: 'comparison', tone: tone(), durationMs: 8000,
      title: comparison.title, headline: `${tied ? 'Tied ' : ''}${ordinal(recap.rank.position)}`,
      subtext: `of ${plural(recap.rank.total, 'attendee')}. ${comparison.subtext}`,
      entries: entries.map((entry) => ({ key: entry.key, name: entry.displayName, shows: entry.totalShows, rank: entry.rank, isCurrentUser: entry.isCurrentUser })),
      srText: `You ranked ${tied ? 'tied ' : ''}${ordinal(recap.rank.position)} of ${recap.rank.total} attendees, with ${plural(recap.totalShows, 'show')}.`,
    })
  }

  const outro = getOutroCopy(recap.year, recap.totalShows)
  const facts = [
    { label: recap.complete ? 'Shows' : 'Shows so far', value: String(recap.totalShows) },
    ...(recap.sets ? [{ label: 'Sets', value: String(recap.sets) }] : []),
    { label: 'Artists', value: String(recap.uniqueArtists) },
    { label: 'Venues', value: String(recap.uniqueVenues) },
    ...(recap.rank ? [{ label: 'Rank', value: `${recap.rank.tiedWith > 0 ? 'Tied ' : ''}${ordinal(recap.rank.position)}` }] : []),
    ...(leadArtist ? [{ label: 'Most seen', value: leadArtist.name }] : []),
    ...(recap.topVenue ? [{ label: 'Top venue', value: recap.topVenue.name }] : []),
    ...(recap.busiestMonth ? [{ label: 'Busiest month', value: `${recap.busiestMonth.month}${recap.busiestMonth.tiedWith > 0 ? ' (tied)' : ''}` }] : []),
    ...(recap.equalMonthRun ? [{ label: 'Steady months', value: `${recap.equalMonthRun.showsPerMonth} a month for ${recap.equalMonthRun.months} months` }] : []),
  ]
  slides.push({
    id: 'outro', kind: 'outro', tone: tone(), durationMs: 10000,
    title: outro.title, headline: outro.headline, subtext: outro.subtext, facts,
    srText: `${outro.title}. ${outro.headline}. ${facts.map((fact) => `${fact.label}: ${fact.value}`).join('. ')}. Copy or share your recap summary.`,
  })

  return slides
}

/** The shareable text summary (attendance only, never an amount). */
export function formatRecapSummary(recap: StoryRecap): string {
  return generateCopySummary(recap)
}
