// Recap artwork (MAINT-08.4, MAINT-14): one entry point for the three styles.
import { defaultThemeId } from '@/lib/theme-registry'
import type { RecapPeriod } from '@/lib/recap-stats'
import { ARTWORK_FORMATS, type ArtworkFormatId } from '../formats'
import type { Palette } from '../palette'
import type { Pen } from '../text'
import { recapColorsFor, type RecapColors } from './colors'
import { drawFestivalLineup } from './festival-lineup'
import { drawPosterWall, type WallFlyer } from './poster-wall'
import type { RecapArtworkInput } from './input'
import type { Report } from './kit'
import { drawYearNumbers } from './year-numbers'

export const RECAP_STYLES = [
  { id: 'wall', label: 'Poster Wall', line: 'Flyers from your shows' },
  { id: 'numbers', label: 'Year in Numbers', line: 'Totals, months and favorites' },
  { id: 'lineup', label: 'My Festival Lineup', line: 'Artists, by billing and times seen' },
] as const
export type RecapStyleId = (typeof RECAP_STYLES)[number]['id']

export function recapStyles(year: RecapPeriod) {
  if (year !== 'all') return RECAP_STYLES
  return [
    RECAP_STYLES[0],
    { id: 'numbers', label: 'Life in Numbers', line: 'Totals, years and favorites' },
    RECAP_STYLES[2],
  ] as const
}

export interface RecapAssets {
  flyers: readonly WallFlyer[]
  palette?: Palette
  /** FT-0210: `flyers` is the member's own priority list; the wall takes the first that fit instead of choosing. */
  chosen?: boolean | 'all'
}

/** Why a style cannot be made for this Recap, or '' when it can. */
export function unavailable(style: RecapStyleId, input: RecapArtworkInput, flyers: number): string {
  const scope = input.year === 'all' ? 'recorded shows' : 'shows this year'
  if (style === 'wall' && !input.flyers.length) return `None of your ${scope} has a flyer`
  if (style === 'wall' && !flyers) return 'Your flyers could not be loaded'
  if (style === 'lineup' && !input.lineup.length) return `None of your ${scope} lists an artist`
  return ''
}

export function renderRecap(
  pen: Pen,
  style: RecapStyleId,
  input: RecapArtworkInput,
  formatId: ArtworkFormatId,
  assets: RecapAssets,
  // Without a member's theme, an annual Recap still gets its year's colours and All time the default theme's.
  colors: RecapColors = recapColorsFor(input.year, defaultThemeId),
): Report {
  const format = ARTWORK_FORMATS.find((candidate) => candidate.id === formatId)!
  pen.ctx.save()
  try {
    if (style === 'wall') return drawPosterWall(pen, input, format, assets.flyers, colors.wall, assets.chosen)
    if (style === 'lineup') return drawFestivalLineup(pen, input, format, colors.lineup)
    return drawYearNumbers(pen, input, format, colors.numbers)
  } finally {
    pen.ctx.restore()
  }
}

export function recapFileName(year: RecapPeriod, style: RecapStyleId, format: ArtworkFormatId): string {
  const period = year === 'all' ? 'all-time' : String(year)
  const slug = style === 'wall' ? 'poster-wall' : style === 'lineup' ? 'festival-lineup' : year === 'all' ? 'life-in-numbers' : 'year-in-numbers'
  return `recap-${period}-${slug}-${format}.png`
}
