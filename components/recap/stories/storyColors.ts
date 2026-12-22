// The story plays in the colours of its period's downloadable artwork (lib/artwork/recap/colors.ts): a year has its own whatever
// the member's theme, and All time follows the theme, as the artwork does. No colour is defined here, only the part each one plays.
import type { CSSProperties } from 'react'
import { recapColorsFor, type RecapColors } from '@/lib/artwork/recap/colors'
import { contrastOf, parseColor, type RGB } from '@/lib/companion/accent'
import type { RecapPeriod } from '@/lib/recap-stats'
import type { ThemeId } from '@/lib/theme-registry'

/** The light on the slides, deep enough for white and muted type at its brightest point, and the accent that reads on it. */
type LightAndAccent = readonly [light: string, accent: string]

// The Lineup colours of a theme do not always hold a light (Monochrome's ground is black), so each theme names its own two.
const ALL_TIME: Record<ThemeId, (colors: RecapColors) => LightAndAccent> = {
  monochrome: ({ numbers, wall }) => [numbers.muted, wall.accent],
  blacklight: ({ numbers, wall }) => [numbers.onBand, wall.accent],
  lemonade: ({ numbers, wall }) => [numbers.accent, wall.accent],
  crimson: ({ lineup }) => [lineup.ground, lineup.alt],
  prism: ({ lineup, wall }) => [lineup.ground, wall.accent],
}

const BLACK: RGB = [0, 0, 0]
const brightness = (color: string) => contrastOf(parseColor(color) ?? BLACK, BLACK)

/** A year's Lineup poster sets one bright and one deep colour on each other; whichever is its ground, the deep one is the light. */
function ofYear({ lineup: { ground, alt } }: RecapColors): LightAndAccent {
  return brightness(ground) < brightness(alt) ? [ground, alt] : [alt, ground]
}

/** The custom properties story.css takes its colours from. */
export function storyColors(period: RecapPeriod, themeId: ThemeId): CSSProperties {
  const artwork = recapColorsFor(period, themeId)
  const [light, accent] = period === 'all' ? ALL_TIME[themeId](artwork) : ofYear(artwork)
  return {
    '--story-ink': artwork.wall.ground,
    '--story-hue': artwork.wall.accent,
    '--story-light': light,
    '--story-accent': accent,
  } as CSSProperties
}
