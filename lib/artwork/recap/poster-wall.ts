// Recap artwork (MAINT-08.4, MAINT-14), "Poster Wall": flyers hung edge to edge, each whole and at its own
// ratio, on the period's Poster Wall palette (colors.ts).
import { drawBlock, type Pen } from '../text'
import type { ArtworkFormat } from '../formats'
import type { Palette } from '../palette'
import { WALL_CAP } from './flyers'
import { automaticWall } from './selection'
import type { RecapArtworkInput } from './input'
import {
  bottomOf, brand, brandMarkWidth, fit, number, owner, periodLine, rankLine, rect, soFar, upper, widthOf, type Report,
} from './kit'

/** `url` is where the flyer came from; it is never drawn. */
export interface WallFlyer { image: CanvasImageSource; width: number; height: number; shows: number; year?: number; url?: string }

const WHITE = '#ffffff'
const SOFT = 'rgba(255,255,255,0.86)'
const GAP = 14
/** A small flyer is not enlarged past this, as on the show artwork. */
const MAX_UPSCALE = 2.4
/** Layouts tried for each wall. */
const TRIES = 16000
const margin = (format: ArtworkFormat) => (format.id === 'story' ? 48 : 52)

interface Shape { width: number; height: number }
export interface Tile { x: number; y: number; w: number; h: number }

/** A flyer, or two groups side by side or stacked. Its height at width `w` is always `a * w + b`, gutters included. */
type Node = { a: number; b: number; count: number } & ({ leaf: number } | { row: boolean; first: Node; second: Node })

function join(first: Node, second: Node, row: boolean): Node {
  const span = { row, first, second, count: first.count + second.count }
  if (!row) return { ...span, a: first.a + second.a, b: first.b + second.b + GAP }
  const a = 1 / (1 / first.a + 1 / second.a)
  return { ...span, a, b: a * (first.b / first.a + second.b / second.a - GAP) }
}

const flyersIn = (node: Node): number[] => ('leaf' in node ? [node.leaf] : [...flyersIn(node.first), ...flyersIn(node.second)])

function place(node: Node, x: number, y: number, w: number, out: Tile[]) {
  const h = node.a * w + node.b
  if ('leaf' in node) { out[node.leaf] = { x, y, w, h }; return }
  if (node.row) {
    const left = (h - node.first.b) / node.first.a
    place(node.first, x, y, left, out)
    place(node.second, x + left + GAP, y, w - left - GAP, out)
    return
  }
  place(node.first, x, y, w, out)
  place(node.second, x, y + node.first.a * w + node.first.b + GAP, w, out)
}

/** A fixed pseudo-random sequence, so the same flyers always hang the same way. */
function sequence(seed: number) {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6d2b79f5) >>> 0
    let value = Math.imul(state ^ (state >>> 15), state | 1)
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61)
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296
  }
}

export interface Wall { tiles: Tile[]; width: number; height: number; coverage: number }

/** Fits one arrangement into the box, shrinking it where a flyer would be enlarged too far. */
function fitTree(root: Node, flyers: readonly Shape[], width: number, height: number): Wall | null {
  let across = root.a * width + root.b <= height ? width : (height - root.b) / root.a
  const tiles: Tile[] = new Array(flyers.length)
  for (let pass = 0; pass < 4; pass++) {
    if (!(across > 0)) return null
    place(root, 0, 0, across, tiles)
    let over = 1
    for (let i = 0; i < tiles.length; i++) {
      if (!(tiles[i].w > 0 && tiles[i].h > 0)) return null
      over = Math.max(over, tiles[i].h / (flyers[i].height * MAX_UPSCALE))
    }
    if (over <= 1.001) break
    across /= over
  }
  const area = tiles.reduce((sum, tile) => sum + tile.w * tile.h, 0)
  return { tiles, width: across, height: root.a * across + root.b, coverage: area / (width * height) }
}

/** More of the box covered is better; flyers much smaller or larger than the rest are worse. */
function score(wall: Wall): number {
  let low = Infinity
  let high = 0
  let side = Infinity
  let total = 0
  for (const tile of wall.tiles) {
    const area = tile.w * tile.h
    total += area
    low = Math.min(low, area)
    high = Math.max(high, area)
    side = Math.min(side, tile.w, tile.h)
  }
  const mean = total / wall.tiles.length
  return wall.coverage ** 3.5 * Math.min(1, low / (mean * 0.6)) ** 1.3 * Math.min(1, (2.3 * mean) / high) * Math.min(1, side / 145)
}

const walls = new Map<string, Wall>()

/**
 * Searches nested rows and columns for the arrangement that best fills the box. It starts from date order and moves
 * flyers where that fits better. Nothing is cropped or stretched and every gutter is the same.
 */
export function wallLayout(flyers: readonly Shape[], width: number, height: number): Wall {
  const key = `${width}x${height}:${flyers.map((flyer) => `${flyer.width}x${flyer.height}`).join(',')}`
  const known = walls.get(key)
  if (known) return known
  const leaves: Node[] = flyers.map((flyer, leaf) => ({ leaf, a: flyer.height / flyer.width, b: 0, count: 1 }))
  const random = sequence([...key].reduce((hash, character) => (Math.imul(hash, 31) + character.charCodeAt(0)) >>> 0, 7))
  const build = (order: readonly number[], from = 0, to = order.length): Node => {
    if (to - from === 1) return leaves[order[from]]
    const cut = from + 1 + Math.floor(((random() + random()) / 2) * (to - from - 1))
    return join(build(order, from, cut), build(order, cut, to), random() < 0.5)
  }
  const swap = (node: Node, one: number, other: number): Node => {
    if ('leaf' in node) return node.leaf === one ? leaves[other] : node.leaf === other ? leaves[one] : node
    return join(swap(node.first, one, other), swap(node.second, one, other), node.row)
  }
  /** One small change inside the arrangement: a group turned the other way, or arranged afresh. */
  const vary = (node: Node): Node => {
    if ('leaf' in node) return node
    const choice = random()
    if (choice < 0.2) return join(node.first, node.second, !node.row)
    if (choice < 0.3) return build(flyersIn(node))
    return random() * node.count < node.first.count
      ? join(vary(node.first), node.second, node.row) : join(node.first, vary(node.second), node.row)
  }
  const dated = flyers.map((_, i) => i)
  let best: Wall = { tiles: [], width: 0, height: 0, coverage: 0 }
  let top = -1
  let kept: Node | null = null
  const consider = (root: Node) => {
    const wall = fitTree(root, flyers, width, height)
    if (!wall) return
    const value = score(wall)
    if (value >= top) { top = value; best = wall; kept = root }
  }
  if (flyers.length) consider(build(dated))
  // A quarter of the tries are fresh arrangements; the rest improve on the best found.
  for (let i = 1; flyers.length > 1 && i < TRIES; i++) {
    if (i < TRIES / 4 || !kept) consider(build(dated))
    else if (random() < 0.45) consider(swap(kept, Math.floor(random() * flyers.length), Math.floor(random() * flyers.length)))
    else consider(vary(kept))
  }
  if (walls.size > 40) walls.clear()
  walls.set(key, best)
  return best
}

/**
 * How much of the year the wall shows: shows whose flyer is on it, out of all shows attended. Flyers that never
 * loaded count for nothing, and with one show there is nothing to say.
 */
export function wallCaption(input: RecapArtworkInput, shows: number): string {
  if (input.shows === 1) return ''
  if (shows >= input.shows) return input.shows === 2 ? 'Both shows' : `All ${number(input.shows)} shows`
  return `${number(shows)} of ${number(input.shows)} shows`
}

/** The totals on the accent. A story has a band of its own height; the other sizes run it to the foot. */
function footerBand(pen: Pen, input: RecapArtworkInput, format: ArtworkFormat, palette: Palette) {
  const stats = input.totals
  const square = format.id === 'square'
  const story = format.id === 'story'
  const pad = margin(format)
  const brandRoom = 230 + brandMarkWidth(pen)
  const column = (format.width - pad * 2 - brandRoom) / 3
  const blocks = stats.map((stat) => ({
    value: fit(pen, stat.value, { width: column - 24, weight: 900, max: square ? 70 : story ? 112 : 92, min: 48, tracking: -0.03, leading: 1 }),
    label: fit(pen, upper(stat.label), { width: column - 24, weight: 900, max: story ? 30 : 26, min: 24, tracking: 0.08 }),
    note: stat.note ? fit(pen, stat.note, { width: column - 20, weight: 700, max: 24, min: 24, lines: 2, leading: 1.15 }) : null,
  }))
  const height = Math.max(...blocks.map((b) => b.value.height + 4 + b.label.height + (b.note ? b.note.height + 6 : 0)))
  const bottom = bottomOf(format)
  const inner = story ? 28 : 18
  const top = bottom - height - inner - 12
  const end = story ? bottom + 24 : format.height
  rect(pen, 0, top - 4, format.width, end - top + 4, palette.accent)
  const first = story ? top - 4 + (end - top + 4 - height) / 2 : top + inner
  blocks.forEach((block, i) => {
    const x = pad + column * i
    let y = drawBlock(pen, block.value, x, first, palette.onAccent)
    y = drawBlock(pen, block.label, x, y + 4, palette.onAccent)
    if (block.note) drawBlock(pen, block.note, x, y + 6, palette.onAccent)
  })
  brand(pen, format.width - pad, story ? first + height - 4 : bottom - 6, palette.onAccent)
  return top - 4
}

function header(pen: Pen, input: RecapArtworkInput, format: ArtworkFormat, palette: Palette) {
  const story = format.id === 'story'
  const allTime = input.year === 'all'
  const pad = margin(format)
  const size = format.id === 'square' ? 132 : story ? 200 : 168
  const year = allTime
    ? fit(pen, 'ALL TIME', { width: size * 2.15, weight: 900, max: Math.round(size * 0.74), min: Math.round(size * 0.74), lines: 2, tracking: -0.04, leading: 0.9 })
    : fit(pen, String(input.year), { width: 560, weight: 900, max: size, min: size, tracking: -0.045, leading: 0.9 })
  const x = pad + widthOf(pen, year) + 30
  const width = format.width - pad - x
  const titleLine = input.name ? upper(owner(input)) : allTime ? 'MY LIFE' : 'MY YEAR'
  const subtitleLine = input.name ? (allTime ? 'LIFE IN LIVE MUSIC' : 'YEAR IN LIVE MUSIC') : 'IN LIVE MUSIC'
  const periodText = allTime ? periodLine(input) : input.complete ? '' : soFar(input)
  const rankText = rankLine(input)
  const lines = [
    { block: fit(pen, titleLine, { width, weight: 900, max: story ? 58 : 52, min: 30, floor: 24, lines: 3, leading: 1.04 }), color: WHITE },
    { block: fit(pen, subtitleLine, { width, weight: 700, max: story ? 38 : 34, min: 26, tracking: 0.02 }), color: SOFT },
    ...(periodText ? [{ block: fit(pen, periodText, { width, weight: 700, max: 26, min: 24 }), color: palette.accent }] : []),
    ...(rankText ? [{ block: fit(pen, rankText, { width, weight: 700, max: 26, min: 24, lines: 2 }), color: SOFT }] : []),
  ]
  const stack = lines.reduce((sum, { block }) => sum + block.height + 6, -6)
  const height = Math.max(year.height, stack)
  const top = format.safeTop
  drawBlock(pen, year, pad - 4, top + (height - year.height) / 2, palette.accent)
  let y = top + (height - stack) / 2
  lines.forEach(({ block, color }) => { y = drawBlock(pen, block, x, y, color) + 6 })
  return top + height
}

/**
 * `pool` is every flyer loaded. By default the wall is the automatic choice from it; with `chosen` (FT-0210) the pool is
 * the member's own priority list and the wall takes the first flyers that fit, or with 'all' every one on it.
 */
export function drawPosterWall(pen: Pen, input: RecapArtworkInput, format: ArtworkFormat, pool: readonly WallFlyer[], palette: Palette, chosen: boolean | 'all' = false): Report {
  const { ctx } = pen
  rect(pen, 0, 0, format.width, format.height, palette.ground)
  const bandTop = footerBand(pen, input, format, palette)
  const top = header(pen, input, format, palette) + (format.id === 'square' ? 22 : 34)

  const flyers = chosen === 'all'
    ? [...pool]
    : chosen
    ? pool.slice(0, WALL_CAP[format.id])
    : automaticWall(pool, WALL_CAP[format.id], input.year === 'all').map((index) => pool[index])
  const shows = flyers.reduce((sum, flyer) => sum + flyer.shows, 0)
  const text = wallCaption(input, shows)
  const width = format.width - margin(format) * 2
  const caption = text ? fit(pen, text, { width, weight: 700, max: 28, min: 24 }) : null
  const bottom = bandTop - (caption ? caption.height + 32 : 24)
  const wall = wallLayout(flyers, width, Math.floor(bottom - top))
  const left = (format.width - wall.width) / 2
  const offset = top + Math.max(0, bottom - top - wall.height) / 2

  ctx.imageSmoothingQuality = 'high'
  wall.tiles.forEach((tile, i) => {
    // Both edges are rounded, so every gutter stays the same width.
    const x = Math.round(left + tile.x)
    const y = Math.round(offset + tile.y)
    const w = Math.round(left + tile.x + tile.w) - x
    const h = Math.round(offset + tile.y + tile.h) - y
    ctx.save()
    ctx.shadowColor = 'rgba(0,0,0,0.45)'
    ctx.shadowBlur = 26
    ctx.shadowOffsetY = 10
    rect(pen, x, y, w, h, '#000000')
    ctx.restore()
    ctx.drawImage(flyers[i].image, x, y, w, h)
    // A hairline outside the flyer, so a near-black one still has an edge on the dark ground.
    ctx.strokeStyle = 'rgba(255,255,255,0.22)'
    ctx.lineWidth = 2
    ctx.strokeRect(x - 1, y - 1, w + 2, h + 2)
  })
  if (caption) drawBlock(pen, caption, format.width / 2, offset + wall.height + 18, palette.accent, 'center')
  return { flyersShown: flyers.length, showsShown: shows, coverage: wall.coverage, caption: text }
}
