// Recap artwork (MAINT-08.4): what the three styles share. Text measuring and fitting are the show artwork's own.
import { fitBlock, setType, write, type Block, type Pen } from '../text'
import type { ArtworkFormat } from '../formats'
import { MONTH_NAMES } from '../../recap-stats'
import type { RecapArtworkInput } from './input'

export const PAD = 64
export const SHORT_MONTHS = MONTH_NAMES.map((month) => month.slice(0, 3))

export const upper = (text: string) => text.toLocaleUpperCase('en-US')
export const number = (value: number) => value.toLocaleString('en-US')
export const plural = (count: number, one: string, many = `${one}s`) => (count === 1 ? one : many)
export const owner = (input: RecapArtworkInput) => (input.name ? `${input.name}’s` : 'My')
export const soFar = (input: RecapArtworkInput) => (input.complete ? '' : `So far, through ${input.through}`)
export const periodLine = (input: RecapArtworkInput): string => {
  if (input.year !== 'all') return soFar(input)
  const from = input.from ?? input.years?.[0]?.year
  const to = input.to ?? input.years?.at(-1)?.year
  if (from !== undefined && to !== undefined) return from === to ? `${to}, so far` : `${from} to ${to}, so far`
  return 'So far'
}
export const bottomOf = (format: ArtworkFormat) => format.height - format.safeBottom

export function rect({ ctx }: Pen, x: number, y: number, w: number, h: number, color: string) {
  ctx.fillStyle = color
  ctx.fillRect(x, y, w, h)
}

export interface LineOptions { width: number; weight: number; max: number; min: number; floor?: number; lines?: number; tracking?: number; leading?: number }

/** One or a few lines, as large as they fit. */
export function fit(pen: Pen, text: string, { width, weight, max, min, floor = Math.min(min, 22), lines = 1, tracking = 0, leading = 1.08 }: LineOptions): Block {
  return fitBlock(pen, text, { width, weight, max, min, floor, maxLines: lines, tracking, leading })
}

/** The width of the widest line of a block. */
export function widthOf(pen: Pen, block: Block): number {
  setType(pen, block.weight, block.size, block.tracking)
  return Math.max(0, ...block.lines.map((text) => pen.ctx.measureText(text).width))
}

export function measure(pen: Pen, text: string, weight: number, size: number, tracking = 0): number {
  setType(pen, weight, size, tracking)
  return pen.ctx.measureText(text).width
}

export const BRAND = 'SHOW TRACKER'

/** The one mention of the product, set as on the Print show artwork. `x` is the left, centre or right edge. */
export function brand(pen: Pen, x: number, baseline: number, color: string, align: 'left' | 'center' | 'right' = 'right') {
  const width = measure(pen, BRAND, 900, 22, 0.14)
  const left = align === 'left' ? x : align === 'center' ? x - width / 2 : x - width
  setType(pen, 900, 22, 0.14)
  write(pen, BRAND, left, baseline, color)
}

export interface Report {
  /** Names printed, as a count from the top of the lineup: always a prefix of the Recap's order. */
  artistsShown?: number
  artistsOmitted?: number
  flyersShown?: number
  caption?: string
  /** Poster Wall: the shows whose flyer is on the wall, and the share of its area the flyers cover. */
  showsShown?: number
  coverage?: number
  /** Festival Lineup: each billing tier's counts and type size, top first. */
  tiers?: Array<{ high: number; low: number; size: number; shown: number }>
}
