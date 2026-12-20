/**
 * Dynamic Copy System for Recap Stories
 * 
 * Generates personalized, data-driven copy for each slide.
 * Tone: Confident but friendly. Short sentences. No fluff.
 * Never shames low numbers. Rewards consistency as much as volume.
 */

import { formatInTimeZone } from 'date-fns-tz'
import { SHOW_TIME_ZONE } from '@/lib/show-calendar'
import { MONTH_NAMES, type EqualMonthRun } from '@/lib/recap-stats'
import type { StoryRecap } from './types'

// ============================================
// INTRO SLIDE COPY
// ============================================

export function getIntroCopy(totalShows: number, year: number): { title: string; headline: string; subtext: string } {
  const title = `Your ${year} Recap`
  
  let headline: string
  if (totalShows === 0) {
    headline = 'A quiet year, musically'
  } else if (totalShows <= 4) {
    headline = 'A year of live music'
  } else if (totalShows <= 11) {
    headline = 'You showed up this year'
  } else if (totalShows <= 19) {
    headline = 'What a year for live music'
  } else {
    headline = 'You were out all year'
  }
  
  const subtext = totalShows > 0 ? 'Tap through your year in shows' : 'Next year is wide open'
  
  return { title, headline, subtext }
}

// ============================================
// TOTAL SHOWS SLIDE COPY
// ============================================

export function getTotalShowsCopy(totalShows: number): { title: string; headline: string; subtext: string } {
  const title = 'Total shows'
  const headline = `${totalShows}`
  
  let subtext: string
  if (totalShows === 0) {
    subtext = 'Sometimes the best shows are the ones you plan for next year'
  } else if (totalShows === 1) {
    subtext = 'You made it out at least once'
  } else if (totalShows <= 4) {
    subtext = 'A few solid nights out'
  } else if (totalShows <= 11) {
    subtext = 'A strong concert year'
  } else if (totalShows <= 19) {
    subtext = 'You kept the streak alive'
  } else {
    subtext = "That's a serious run"
  }
  
  return { title, headline, subtext }
}

// ============================================
// MONTHLY AVERAGE SLIDE COPY
// ============================================

export function getMonthlyAvgCopy(avgPerMonth: number): { title: string; headline: string; subtext: string } {
  const title = 'Monthly average'
  const headline = avgPerMonth.toFixed(1)
  
  let subtext: string
  if (avgPerMonth < 0.5) {
    subtext = 'Saved for special occasions'
  } else if (avgPerMonth < 1.0) {
    subtext = 'Every now and then'
  } else if (avgPerMonth < 1.5) {
    subtext = 'About once a month'
  } else if (avgPerMonth < 2.5) {
    subtext = 'Almost every other week'
  } else {
    subtext = 'Nearly every week'
  }
  
  return { title, headline, subtext }
}

// ============================================
// BUSIEST MONTH SLIDE COPY
// ============================================

export function getBusiestMonthCopy(
  busiestMonth: string,
  busiestMonthCount: number
): { title: string; headline: string; subtext: string } {
  const title = 'Busiest month'
  const headline = busiestMonth
  
  // Check for peak show season (Sep/Oct)
  const peakSeasonMonths = ['Sep', 'Oct', 'September', 'October']
  const isPeakSeason = peakSeasonMonths.some(m => busiestMonth.includes(m))
  
  let subtext: string
  if (busiestMonthCount === 1) {
    subtext = isPeakSeason ? 'Right on schedule' : 'You picked your moment'
  } else if (busiestMonthCount === 2) {
    subtext = isPeakSeason ? 'Right in peak season' : 'A good month to go out'
  } else if (busiestMonthCount === 3) {
    subtext = isPeakSeason ? 'A busy fall' : 'You were in a groove'
  } else {
    subtext = isPeakSeason ? 'You owned the fall' : 'You were everywhere'
  }
  
  return { title, headline, subtext }
}

// ============================================
// TOP VENUE SLIDE COPY
// ============================================

export function getTopVenueCopy(
  topVenue: string,
  topVenueCount: number
): { title: string; headline: string; subtext: string } {
  const title = 'Top venue'
  const headline = topVenue
  
  let subtext: string
  if (topVenueCount === 1) {
    subtext = 'One and done'
  } else if (topVenueCount === 2) {
    subtext = 'You came back for more'
  } else {
    subtext = 'Your second home'
  }
  
  return { title, headline, subtext }
}

// ============================================
// RANKING SLIDE COPY
// ============================================

export function getRankingCopy(
  position: number,
  total: number
): { title: string; headline: string; subtext: string; footer: string } {
  const title = 'Your ranking'
  const headline = `#${position}`
  
  let subtext: string
  if (position === 1) {
    subtext = 'Top of the leaderboard'
  } else if (position <= 3) {
    subtext = 'Podium finish'
  } else if (position <= Math.ceil(total / 2)) {
    subtext = 'Solid showing'
  } else {
    subtext = 'Room to climb next year'
  }
  
  const footer = `Out of ${total} attendees`
  
  return { title, headline, subtext, footer }
}

// ============================================
// EQUAL-COUNT MONTHS COPY (FT-0194)
// ============================================

/**
 * The words for a run of consecutive months with the same positive show count. `figure` is the headline ("3 shows a
 * month"), `length` the run ("4 months in a row"), `range` the first and last month ("March to May"; with the year,
 * short names, "Nov 2025 to Jan 2026", for All time where a run may cross New Year) and `sentence` the whole line.
 */
export function describeEqualMonthRun(run: EqualMonthRun, withYear = false) {
  const month = ({ year, monthIndex }: { year: number; monthIndex: number }) =>
    withYear ? `${MONTH_NAMES[monthIndex].slice(0, 3)} ${year}` : MONTH_NAMES[monthIndex]
  const figure = `${run.showsPerMonth} ${run.showsPerMonth === 1 ? 'show' : 'shows'} a month`
  const length = `${run.months} months in a row`
  const range = `${month(run.from)} to ${month(run.to)}`
  const others = run.otherRuns > 0 ? `${run.otherRuns} other ${run.otherRuns === 1 ? 'run' : 'runs'}` : ''
  return { figure, length, range, others, sentence: `${figure} for ${run.months} months, ${range}` }
}

// ============================================
// MONTHLY CHART SLIDE COPY
// ============================================

export function getMonthlyChartCopy(
  monthlyCounts: readonly number[],
  busiestMonth: string,
  /** The other months on the busiest month's count (FC-048, QA-008). */
  tiedMonths: readonly string[] = [],
  /** The year's equal-count run, in words (FT-0194): the most specific thing the chart can say. */
  steadyRun: string | null = null
): { title: string; subtext: string } {
  const title = 'Your year in shows'
  
  const values = [...monthlyCounts]
  const nonZeroValues = values.filter(v => v > 0)
  const maxValue = Math.max(...values)
  const avgValue = nonZeroValues.length > 0 
    ? nonZeroValues.reduce((a, b) => a + b, 0) / nonZeroValues.length 
    : 0
  
  // Check if one month (or two tied months) dominates (more than 2x the average). A tie is never credited to one month.
  const dominantMonth = maxValue > avgValue * 2 && maxValue >= 3 && tiedMonths.length <= 1
  
  // Check if spread evenly (standard deviation is low)
  const variance = nonZeroValues.length > 0
    ? nonZeroValues.reduce((sum, val) => sum + Math.pow(val - avgValue, 2), 0) / nonZeroValues.length
    : 0
  const stdDev = Math.sqrt(variance)
  const isEvenlySpread = stdDev < 1 && nonZeroValues.length >= 4
  
  let subtext: string
  if (steadyRun) {
    subtext = steadyRun
  } else if (dominantMonth) {
    subtext = tiedMonths.length ? `${busiestMonth} and ${tiedMonths[0]} carried the year` : `${busiestMonth} carried the year`
  } else if (isEvenlySpread) {
    subtext = 'Pretty consistent all year'
  } else {
    subtext = 'Busy stretches and quiet ones'
  }
  
  return { title, subtext }
}

// ============================================
// TOP ARTISTS SLIDE COPY
// ============================================

export function getTopArtistsCopy(): { title: string } {
  return { title: 'Top artists' }
}

export function getArtistBadge(shows: number, isTopArtist: boolean): string | undefined {
  if (!isTopArtist) return undefined
  
  if (shows === 1) {
    return 'Debut'
  } else if (shows === 2) {
    return 'Repeat listen'
  } else {
    return 'On rotation'
  }
}

// ============================================
// COMPARISON SLIDE COPY
// ============================================

export function getComparisonCopy(
  position: number,
  total: number
): { title: string; subtext: string } {
  const title = 'How you compare'
  
  let subtext: string
  if (position === 1) {
    subtext = 'Leading the pack'
  } else if (position <= 3) {
    subtext = 'Right up there with the best'
  } else if (position <= Math.ceil(total / 2)) {
    subtext = 'Holding your own'
  } else {
    subtext = 'Every show counts'
  }
  
  return { title, subtext }
}

// ============================================
// OUTRO SLIDE COPY
// ============================================

export function getOutroCopy(year: number, totalShows: number): { title: string; headline: string; subtext: string } {
  const title = "That's a wrap"
  
  let headline: string
  if (totalShows === 0) {
    headline = `${year} was a reset year`
  } else if (totalShows <= 11) {
    headline = `${year} was a good year`
  } else if (totalShows <= 19) {
    headline = `${year} was loud`
  } else {
    headline = `${year} was a big year`
  }
  
  const subtext = 'Share your recap'
  
  return { title, headline, subtext }
}

// ============================================
// COPY SUMMARY (clipboard and share sheet)
// ============================================

/**
 * The shareable text: attendance figures only. Never an amount, a ticket detail or a badge, so sharing a recap
 * reveals nothing private.
 */
export function generateCopySummary(recap: StoryRecap): string {
  const times = (count: number, one: string, tied: boolean) => ` (${count} ${one}${count === 1 ? '' : 's'}${tied ? ', tied' : ''})`
  if (recap.year === 'all') {
    const since = recap.firstShow ? formatInTimeZone(recap.firstShow.dateTime, SHOW_TIME_ZONE, 'MMMM yyyy') : ''
    const lines = [`My all-time concert recap, so far${since ? ` (since ${since})` : ''}:`, '']
    lines.push(`I went to ${recap.totalShows} show${recap.totalShows !== 1 ? 's' : ''}`)
    if (recap.uniqueArtists > 0) lines.push(`Artists seen: ${recap.uniqueArtists}`)
    if (recap.uniqueVenues > 0) lines.push(`Venues: ${recap.uniqueVenues}`)
    const artist = recap.topArtists[0]
    if (artist) lines.push(`Most seen artist: ${artist.name}${times(artist.count, 'show', artist.tied)}`)
    if ((recap.activeYears ?? 0) > 1 && recap.busiestYear) {
      const current = recap.busiestYear.year === recap.currentYear ? ' (so far)' : ''
      const tied = recap.busiestYear.ties.length > 0 ? ' (tied)' : ''
      lines.push(`Busiest year: ${recap.busiestYear.year}${current}${tied}`)
    }
    if (recap.busiestMonth) {
      lines.push(`Busiest month: ${recap.busiestMonth.month}${recap.busiestMonth.tiedWith > 0 ? ' (tied)' : ''}`)
    }
    if (recap.equalMonthRun) lines.push(`Steady months: ${describeEqualMonthRun(recap.equalMonthRun, true).sentence}`)
    if (recap.topVenue) lines.push(`Top venue: ${recap.topVenue.name}${times(recap.topVenue.count, 'visit', recap.topVenue.tiedWith > 0)}`)
    if (recap.rank) lines.push(`Ranked ${ordinal(recap.rank.position)}${recap.rank.tiedWith > 0 ? ' (tied)' : ''} out of ${recap.rank.total} attendees`)
    return lines.join('\n')
  }
  const soFar = recap.complete ? '' : ' so far'
  const lines = [`My ${recap.year} concert recap${soFar}:`, '']
  lines.push(`I went to ${recap.totalShows} show${recap.totalShows !== 1 ? 's' : ''} (avg ${recap.avgPerMonth.toFixed(1)}/month over ${recap.monthsCovered} month${recap.monthsCovered !== 1 ? 's' : ''})`)
  if (recap.uniqueArtists > 0) lines.push(`Artists seen: ${recap.uniqueArtists}`)
  if (recap.uniqueVenues > 0) lines.push(`Venues: ${recap.uniqueVenues}`)
  const artist = recap.topArtists[0]
  if (artist) lines.push(`Most seen artist: ${artist.name}${times(artist.count, 'show', artist.tied)}`)
  if (recap.busiestMonth) lines.push(`Busiest month: ${recap.busiestMonth.month}${recap.busiestMonth.tiedWith > 0 ? ' (tied)' : ''}`)
  if (recap.equalMonthRun) lines.push(`Steady months: ${describeEqualMonthRun(recap.equalMonthRun).sentence}`)
  if (recap.topVenue) lines.push(`Top venue: ${recap.topVenue.name}${times(recap.topVenue.count, 'visit', recap.topVenue.tiedWith > 0)}`)
  if (recap.rank) lines.push(`Ranked ${ordinal(recap.rank.position)}${recap.rank.tiedWith > 0 ? ' (tied)' : ''} out of ${recap.rank.total} attendees`)
  return lines.join('\n')
}

/** 1st, 2nd, 3rd, 4th, 11th, 12th, 13th, 21st ... */
export function ordinal(value: number): string {
  const j = value % 10
  const k = value % 100
  if (j === 1 && k !== 11) return `${value}st`
  if (j === 2 && k !== 12) return `${value}nd`
  if (j === 3 && k !== 13) return `${value}rd`
  return `${value}th`
}
