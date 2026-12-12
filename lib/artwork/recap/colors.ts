// Recap artwork palettes. Neither kind depends on light or dark appearance.
// - All time follows the member's application theme (MAINT-14, DEC-258, DEC-259): one dedicated palette per theme,
//   exhaustive over `ThemeId` so a new theme must define its Recap colours at compile time.
// - An annual Recap has its own colour identity instead (B-119, DEC-258 as clarified by DEC-401). The year alone
//   chooses it, so every member exporting the same year gets the same colours, and the theme never changes them.
import type { RecapPeriod } from '@/lib/recap-stats'
import type { ThemeId } from '@/lib/theme-registry'
import type { Palette } from '../palette'

export interface NumbersColors { id: string; paper: string; ink: string; accent: string; muted: string; onBand: string }
export interface LineupColors { id: string; ground: string; hi: string; lo: string; alt: string; on: string }
export interface RecapColors { wall: Palette; numbers: NumbersColors; lineup: LineupColors }

export const RECAP_COLORS: Record<ThemeId, RecapColors> = {
  monochrome: {
    wall: { ground: '#0f0f0f', accent: '#f2f0ea', onAccent: '#0f0f0f' },
    numbers: { id: 'newsprint', paper: '#f2f0ea', ink: '#383838', accent: '#050505', muted: '#55534f', onBand: '#cfccc4' },
    lineup: { id: 'silver', ground: '#101010', hi: '#cfccc4', lo: '#ffffff', alt: '#989690', on: '#101010' },
  },
  blacklight: {
    wall: { ground: '#000000', accent: '#22d3ee', onAccent: '#001a20' },
    numbers: { id: 'uv-black', paper: '#06070a', ink: '#eafcff', accent: '#22d3ee', muted: '#9fb0b8', onBand: '#0a566c' },
    lineup: { id: 'ultraviolet', ground: '#16052e', hi: '#22d3ee', lo: '#ffffff', alt: '#f0abfc', on: '#04161c' },
  },
  lemonade: {
    wall: { ground: '#14260a', accent: '#e4f15c', onAccent: '#14260a' },
    numbers: { id: 'lemon-cream', paper: '#fbf7d6', ink: '#1a240f', accent: '#346503', muted: '#53583c', onBand: '#c4ee55' },
    lineup: { id: 'zest', ground: '#f4e867', hi: '#274d02', lo: '#14200a', alt: '#6a4300', on: '#fbf7d6' },
  },
  crimson: {
    wall: { ground: '#19191a', accent: '#ff5c60', onAccent: '#1a0002' },
    numbers: { id: 'press-red', paper: '#faf7f5', ink: '#19191a', accent: '#a6000b', muted: '#5e5757', onBand: '#fd8c7f' },
    lineup: { id: 'full-red', ground: '#8b0007', hi: '#ffcdc4', lo: '#ffffff', alt: '#ffb3a7', on: '#5c0004' },
  },
  prism: {
    wall: { ground: '#14123a', accent: '#a5b4fc', onAccent: '#171445' },
    numbers: { id: 'indigo-day', paper: '#eef1f7', ink: '#0f1222', accent: '#4f46e5', muted: '#424760', onBand: '#f9a8d4' },
    lineup: { id: 'indigo-glass', ground: '#3b2fb4', hi: '#bae6fd', lo: '#ffffff', alt: '#fbcfe8', on: '#2a1f80' },
  },
}

/** An annual Recap's colour identity: one coordinated palette for each of the three styles. */
export interface AnnualRecapColors extends RecapColors { id: string; name: string }

/** The year the cycle of identities starts from. Moving it would repaint every year, so it is fixed. */
export const ANNUAL_CYCLE_START = 2019

/**
 * The annual identities in year order from `ANNUAL_CYCLE_START`, repeating every eight years in both directions.
 * A year's identity depends on nothing but the year, so a new year never moves an earlier one. Neighbouring years
 * are far apart in hue, including the wrap from the last entry to the first. 2025 is yellow and 2026 red, as the
 * owner directed. Every text pairing is 5:1 or better (tests/recap/recap-annual-palettes.test.mjs).
 * Approved by the owner, with the eight-year cycle and the dark-paper Numbers editions (B-119, DEC-405).
 */
export const ANNUAL_RECAP_COLORS: readonly AnnualRecapColors[] = [
  { // 2019, 2027, 2035, …
    id: 'cobalt', name: 'Cobalt blue',
    wall: { ground: '#0a152a', accent: '#5a93ff', onAccent: '#0a162e' },
    numbers: { id: 'cobalt-numbers', paper: '#f2f7ff', ink: '#131b29', accent: '#0055ed', muted: '#5a6475', onBand: '#739ff1' },
    lineup: { id: 'cobalt-lineup', ground: '#003eb4', hi: '#bed5ff', lo: '#ffffff', alt: '#a2c3ff', on: '#0c2d6f' },
  },
  { // 2020, 2028, 2036, …
    id: 'tangerine', name: 'Tangerine',
    wall: { ground: '#260f03', accent: '#ff7800', onAccent: '#361b0b' },
    numbers: { id: 'tangerine-numbers', paper: '#1d1009', ink: '#fff0e8', accent: '#ff8432', muted: '#9d897e', onBand: '#963828' },
    lineup: { id: 'tangerine-lineup', ground: '#ff8f4b', hi: '#550800', lo: '#211209', alt: '#6f1b0d', on: '#f6dfd3' },
  },
  { // 2021, 2029, 2037, …
    id: 'lagoon', name: 'Lagoon teal',
    wall: { ground: '#001b1a', accent: '#00a8a4', onAccent: '#001c1b' },
    numbers: { id: 'lagoon-numbers', paper: '#eefaf9', ink: '#071f1e', accent: '#006f6d', muted: '#506968', onBand: '#00b5b2' },
    lineup: { id: 'lagoon-lineup', ground: '#005957', hi: '#9aece8', lo: '#ffffff', alt: '#00e2dd', on: '#003b3a' },
  },
  { // 2022, 2030, 2038, …
    id: 'fuchsia', name: 'Fuchsia',
    wall: { ground: '#250c18', accent: '#ff4cac', onAccent: '#260b18' },
    numbers: { id: 'fuchsia-numbers', paper: '#fef4f8', ink: '#25151c', accent: '#c00079', muted: '#735e66', onBand: '#e281ad' },
    lineup: { id: 'fuchsia-lineup', ground: '#8c0057', hi: '#ffbfda', lo: '#ffffff', alt: '#ffa4cc', on: '#5c0b39' },
  },
  { // 2023, 2031, 2039, …
    id: 'emerald', name: 'Emerald green',
    wall: { ground: '#041c0b', accent: '#00ad58', onAccent: '#021d0b' },
    numbers: { id: 'emerald-numbers', paper: '#f1f9f3', ink: '#0f1f14', accent: '#007439', muted: '#57685b', onBand: '#58b575' },
    lineup: { id: 'emerald-lineup', ground: '#005d2d', hi: '#b5ecc3', lo: '#ffffff', alt: '#6be592', on: '#003e1c' },
  },
  { // 2024, 2032, 2040, …
    id: 'violet', name: 'Violet',
    wall: { ground: '#191127', accent: '#af79ff', onAccent: '#1b112a' },
    numbers: { id: 'violet-numbers', paper: '#f8f5fe', ink: '#1d1727', accent: '#8531de', muted: '#676174', onBand: '#b08fe8' },
    lineup: { id: 'violet-lineup', ground: '#6400b1', hi: '#d7c4fd', lo: '#ffffff', alt: '#cbaeff', on: '#3e1e65' },
  },
  { // 2025, 2033, 2041, …
    id: 'marigold', name: 'Marigold yellow',
    wall: { ground: '#1d1500', accent: '#fecf00', onAccent: '#372d0c' },
    numbers: { id: 'marigold-numbers', paper: '#181306', ink: '#f8f3e5', accent: '#facc00', muted: '#938c78', onBand: '#894400' },
    lineup: { id: 'marigold-lineup', ground: '#ffd11e', hi: '#6f3600', lo: '#332d1c', alt: '#874300', on: '#ece4cf' },
  },
  { // 2026, 2034, 2042, …
    id: 'signal-red', name: 'Signal red',
    wall: { ground: '#270d0a', accent: '#ff5c53', onAccent: '#290b09' },
    numbers: { id: 'signal-red-numbers', paper: '#fff4f2', ink: '#271513', accent: '#c90015', muted: '#755e5b', onBand: '#e98176' },
    lineup: { id: 'signal-red-lineup', ground: '#94000c', hi: '#ffc3bc', lo: '#ffffff', alt: '#ffa89e', on: '#620a0b' },
  },
]

/** The colour identity of an annual Recap for `year`. */
export function annualRecapColors(year: number): AnnualRecapColors {
  const count = ANNUAL_RECAP_COLORS.length
  return ANNUAL_RECAP_COLORS[(((Math.trunc(year) - ANNUAL_CYCLE_START) % count) + count) % count]
}

/** The artwork colours for a Recap period: the year's own for an annual Recap, the member's theme for All time. */
export function recapColorsFor(period: RecapPeriod, themeId: ThemeId): RecapColors {
  return period === 'all' ? RECAP_COLORS[themeId] : annualRecapColors(period)
}

/** What a period's artwork colours depend on, so a preview is redrawn exactly when they can change. */
export function recapPaletteKey(period: RecapPeriod, themeId: ThemeId): string {
  return period === 'all' ? `theme:${themeId}` : `year:${period}`
}
