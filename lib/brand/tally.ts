// ---------------------------------------------------------------------------
// The Tally brand identity (DEC-500, FC-052): the one source of the mark's geometry and colours. The header mark
// (components/BrandMark.tsx), the mark drawn in show and Recap artwork, and every bundled icon, favicon and startup image
// (scripts/generate-brand-assets.mjs) are drawn from these values, so they cannot drift apart.
//
// Four leaning beams (pink, yellow, lime, cyan) crossed by a fifth stroke, in a 100-unit box with round caps. Values come
// from the accepted review package (Concept 07, "Tally"); its specification, with the reasoning behind the two adjusted
// values below (the 1.5-unit optical offset and the pixel-fitted 16 and 32 px drawings), is archived in the private
// documentation repository (DESIGN.md "Brand identity").
//
// Pure and client-safe: no environment, no network, no DOM.
// ---------------------------------------------------------------------------

export type TallyStrokeId = 'pink' | 'yellow' | 'lime' | 'cyan' | 'strike'
export type TallyPalette = Readonly<Record<TallyStrokeId, string>>

export const TALLY_STROKE_WIDTH = 7.5

/** The five strokes in drawing order: the strike is drawn last, over the beams. */
export const TALLY_STROKES: readonly { id: TallyStrokeId; from: readonly [number, number]; to: readonly [number, number] }[] = [
  { id: 'pink', from: [28, 82], to: [21, 20] },
  { id: 'yellow', from: [40, 82], to: [36, 18] },
  { id: 'lime', from: [52, 82], to: [53, 18] },
  { id: 'cyan', from: [64, 82], to: [70, 20] },
  { id: 'strike', from: [13, 68], to: [84, 32] },
]

/** The ink's bounding box in the 100-unit box (round caps included): x 9.25 to 87.75, y 14.25 to 85.75. */
export const TALLY_INK = { left: 9.25, right: 87.75, top: 14.25, bottom: 85.75 } as const

/** For dark grounds, including the launcher tile. */
export const TALLY_DARK_GROUND: TallyPalette = { pink: '#FF3D6E', yellow: '#FFD43B', lime: '#C8F031', cyan: '#2DE2E6', strike: '#F5F5FF' }
/** For light grounds: the same hues, deepened so each beam holds on white. */
export const TALLY_LIGHT_GROUND: TallyPalette = { pink: '#E0245A', yellow: '#C98A00', lime: '#4F8F00', cyan: '#058E9E', strike: '#13132E' }
/** The launcher tile and the dark startup screen. */
export const TALLY_TILE = '#0B0B26'

/** Tiles shift the mark right by 1.5 units so its ink, not its box, is centred (the ink sits left of the box centre). */
export const TALLY_OPTICAL_OFFSET_X = 1.5

/** The mark's share of a tile: 0.80 on the square and rounded tiles; 0.64 inside the maskable safe zone. */
export const TALLY_TILES = {
  square: { markScale: 0.8, cornerRadius: 0 },
  rounded: { markScale: 0.8, cornerRadius: 0.225 },
  maskable: { markScale: 0.64, cornerRadius: 0 },
} as const
export type TallyTile = keyof typeof TALLY_TILES

/** Numbers as the review package wrote them: at most three decimals. */
const n = (value: number) => String(Math.round(value * 1000) / 1000)

/** The five strokes as SVG lines in the 100-unit box, in one colour or a palette. */
export function tallyMarkLines(palette: TallyPalette | string, strokeWidth = TALLY_STROKE_WIDTH): string {
  return TALLY_STROKES.map(({ id, from, to }) => {
    const colour = typeof palette === 'string' ? palette : palette[id]
    return `<line x1="${from[0]}" y1="${from[1]}" x2="${to[0]}" y2="${to[1]}" stroke="${colour}" stroke-width="${strokeWidth}" stroke-linecap="round"/>`
  }).join('')
}

/** The launcher icon on its tile, drawn in a 1024-unit box and rendered at `size` pixels. */
export function tallyIconSvg(tile: TallyTile, size = 1024): string {
  const { markScale, cornerRadius } = TALLY_TILES[tile]
  const k = (markScale * 1024) / 100
  const radius = cornerRadius ? ` rx="${n(cornerRadius * 1024)}"` : ''
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024" width="${size}" height="${size}" role="img" aria-label="Show Tracker"><title>Show Tracker</title>`
    + `<rect width="1024" height="1024"${radius} fill="${TALLY_TILE}"/>`
    + `<g transform="translate(${n(512 + TALLY_OPTICAL_OFFSET_X * k)} 512) scale(${n(k)}) translate(-50 -50)">${tallyMarkLines(TALLY_DARK_GROUND)}</g></svg>`
}

/**
 * The favicon drawings, fitted to the pixel grid so all five strokes stay apart: at 16 px upright 2-pixel beams, at
 * 32 px 3-pixel beams that keep the lean. Both sit on the rounded tile. Coordinates are pixels of the target grid.
 */
export function tallySmallSvg(grid: 16 | 32, size: number = grid): string {
  const head = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${grid} ${grid}" width="${size}" height="${size}" role="img" aria-label="Show Tracker"><title>Show Tracker</title>`
  const P = TALLY_DARK_GROUND
  if (grid === 16) {
    const beams = ([['pink', 3, 2.5, 11], ['yellow', 6, 2, 11.5], ['lime', 9, 2, 11.5], ['cyan', 12, 2.5, 11]] as const)
      .map(([id, x, y, h]) => `<rect x="${x}" y="${y}" width="2" height="${h}" rx="1" fill="${P[id]}"/>`).join('')
    return `${head}<rect width="16" height="16" rx="3.5" fill="${TALLY_TILE}"/>${beams}`
      + `<line x1="1.6" y1="11.4" x2="14.4" y2="4.6" stroke="${P.strike}" stroke-width="2" stroke-linecap="round"/></svg>`
  }
  const lines = ([['pink', 9.5, 26, 8, 6.5], ['yellow', 14, 26, 13.5, 6], ['lime', 18.5, 26, 18.5, 6], ['cyan', 23, 26, 24.5, 6.5], ['strike', 4, 22, 28, 10]] as const)
    .map(([id, x1, y1, x2, y2]) => `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="${P[id]}" stroke-width="3" stroke-linecap="round"/>`).join('')
  return `${head}<rect width="32" height="32" rx="7" fill="${TALLY_TILE}"/>${lines}</svg>`
}

// ---- Canvas -----------------------------------------------------------------------------------------------------------

/** The part of a 2D context the mark needs (a browser canvas, or a test recorder). */
export interface MarkContext {
  strokeStyle: unknown
  lineWidth: number
  lineCap: CanvasLineCap
  save(): void
  restore(): void
  beginPath(): void
  moveTo(x: number, y: number): void
  lineTo(x: number, y: number): void
  stroke(): void
}

/** How tall the mark's ink is on a picture, in cap heights of the type it stands for (FT-0401; 1.45 until V2.2.5). */
const MARK_HEIGHT = 1.75

/**
 * The mark on a picture (DEC-500 D-7): one colour, its ink in proportion to the text's cap height and centred on the caps, then a gap
 * of 0.55 cap heights.
 */
export function brandMarkSize(capHeight: number, height = MARK_HEIGHT) {
  const k = (capHeight * height) / (TALLY_INK.bottom - TALLY_INK.top)
  return { scale: k, width: (TALLY_INK.right - TALLY_INK.left) * k, gap: capHeight * 0.55 }
}

/** Draws the mark in one colour with its ink's left edge at `inkLeft` and its ink centred on `centreY`. */
export function drawTallyMark(ctx: MarkContext, inkLeft: number, centreY: number, scale: number, colour: string) {
  const ox = inkLeft - TALLY_INK.left * scale
  const oy = centreY - 50 * scale
  ctx.save()
  ctx.strokeStyle = colour
  ctx.lineWidth = TALLY_STROKE_WIDTH * scale
  ctx.lineCap = 'round'
  for (const { from, to } of TALLY_STROKES) {
    ctx.beginPath()
    ctx.moveTo(ox + from[0] * scale, oy + from[1] * scale)
    ctx.lineTo(ox + to[0] * scale, oy + to[1] * scale)
    ctx.stroke()
  }
  ctx.restore()
}
