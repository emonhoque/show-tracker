// ---------------------------------------------------------------------------
// Generated artwork for a show without an official poster (FT-0211, V2.1.4). Pure and deterministic: the same show always gets the
// same picture, drawn on the client or the server from a handful of non-private attributes (the show's id, title, venue and
// city), with no stored file, no network, no canvas and no clock. A picture is a fixed dark tile in the Tally brand's own colours
// (so it holds in every theme, Light and Dark, like the mark itself), a tally-mark motif that varies with the id, a dashed frame
// and a "Generated art" caption, none of which an official poster has: it cannot be mistaken for one.
//
// The component that draws it is components/artwork/GeneratedShowArt.tsx, the only place it is drawn (every surface that shows a
// poster routes through it). Official posters are never replaced or altered: it appears only where there is no poster, or the
// poster failed to load.
// ---------------------------------------------------------------------------

import { TALLY_DARK_GROUND, TALLY_STROKES, TALLY_STROKE_WIDTH, type TallyStrokeId } from '@/lib/brand/tally'

/** What the picture may be made from. Nothing else about a show (members, tickets, notes, money) ever reaches it. */
export interface GeneratedArtInput {
  id?: string | null
  title: string
  venue?: string | null
  city?: string | null
}

/** Dark grounds only, so the text and the beams hold in every theme. Each pairs with the brand's four beam colours at 3:1 or better (tests). */
export const ART_GROUNDS = ['#0B0B26', '#1C0B2B', '#071F2B', '#0D2314', '#2B1109', '#14141F'] as const
export const ART_INK = '#F5F5FF'
export const ART_INK_QUIET = '#C4C4E4'
export const ART_BEAM_COLOURS: Readonly<Record<'pink' | 'yellow' | 'lime' | 'cyan', string>> = {
  pink: TALLY_DARK_GROUND.pink, yellow: TALLY_DARK_GROUND.yellow, lime: TALLY_DARK_GROUND.lime, cyan: TALLY_DARK_GROUND.cyan,
}
export const ART_CAPTION = 'GENERATED ART'

export type ArtColour = TallyStrokeId
export interface ArtLine { x1: number; y1: number; x2: number; y2: number; colour: ArtColour; width: number }
export type ArtFamily = 'count' | 'fan' | 'mark'

export interface GeneratedArtSpec {
  seed: number
  ground: string
  family: ArtFamily
  /** Degrees; the motif's tilt. */
  rotation: number
  /** The motif drawn in a 100-unit box (the same box as the Tally mark). */
  lines: ArtLine[]
  /** At most two lines of the title, each short enough for the poster layout. */
  titleLines: string[]
  /** "Venue, City", shortened to one line, or ''. */
  place: string
}

/** 32-bit FNV-1a over the text's UTF-16 code units. */
export function hashText(text: string): number {
  let hash = 0x811c9dc5
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i)
    hash = Math.imul(hash, 0x01000193)
  }
  return hash >>> 0
}

/** A small deterministic generator (mulberry32). */
export function seededRandom(seed: number): () => number {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6d2b79f5) >>> 0
    let t = state
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const round = (value: number) => Math.round(value * 100) / 100
const BEAMS: readonly ArtColour[] = ['pink', 'yellow', 'lime', 'cyan']

/** One group of up to five tally marks (four beams and the strike through them) with its top-left corner at (x, y). */
function tallyGroup(x: number, y: number, count: number, order: readonly ArtColour[], lean: number, width: number): ArtLine[] {
  const height = 26
  const gap = 8.6
  const lines: ArtLine[] = []
  for (let i = 0; i < Math.min(count, 4); i++) {
    lines.push({ x1: round(x + i * gap), y1: round(y + height), x2: round(x + i * gap + lean), y2: y, colour: order[i % 4], width })
  }
  if (count >= 5) lines.push({ x1: round(x - 4), y1: round(y + height - 5), x2: round(x + 3 * gap + lean + 4), y2: round(y + 5), colour: 'strike', width })
  return lines
}

/** The "count" motif: one group of five tally marks (four and the strike), as the brand mark reads. It was once a seeded 3 to 22 tallies in several groups; that read as a score, not a mark (owner review, FT-0211). */
function countMotif(rng: () => number): ArtLine[] {
  const total = 5
  const order = rotate(BEAMS, Math.floor(rng() * 4))
  const lean = 2 + rng() * 3
  const width = 3.4
  const lines: ArtLine[] = []
  const groups = Math.ceil(total / 5)
  for (let g = 0; g < groups; g++) {
    const inGroup = Math.min(5, total - g * 5)
    const column = g % 2
    const row = Math.floor(g / 2)
    // Two columns, up to three rows, centred in the 100 box as a block.
    const rowsInUse = Math.ceil(groups / 2)
    const columnsInRow = row === rowsInUse - 1 && groups % 2 === 1 ? 1 : 2
    const x = columnsInRow === 1 ? 28 : column * 46
    lines.push(...tallyGroup(x, row * 36, inGroup, order, lean, width))
  }
  return fit(lines, 92, 2.2)
}

/** The "fan" motif: leaning beams opening out from one corner, the strike across them. */
function fanMotif(rng: () => number): ArtLine[] {
  const order = rotate(BEAMS, Math.floor(rng() * 4))
  const count = 5 + Math.floor(rng() * 3)
  const spread = 52 + rng() * 22
  const lines: ArtLine[] = []
  for (let i = 0; i < count; i++) {
    const angle = ((-spread / 2 + (spread * i) / (count - 1)) * Math.PI) / 180
    const length = 62 + (i % 2) * 12
    lines.push({
      x1: round(50 - Math.sin(angle) * 6), y1: 88,
      x2: round(50 + Math.sin(angle) * length), y2: round(88 - Math.cos(angle) * length),
      colour: order[i % 4], width: 4,
    })
  }
  lines.push({ x1: 18, y1: 70, x2: 82, y2: 38, colour: 'strike', width: 3 })
  return fit(lines, 92, 1.3)
}

/** The "mark" motif: the Tally mark itself, in the brand's colours, rotated into a different place by each show. */
function markMotif(rng: () => number): ArtLine[] {
  const order = rotate(BEAMS, Math.floor(rng() * 4))
  let beam = 0
  return TALLY_STROKES.map(({ id, from, to }) => ({
    x1: from[0], y1: from[1], x2: to[0], y2: to[1],
    colour: id === 'strike' ? 'strike' : order[beam++], width: round(TALLY_STROKE_WIDTH * 1.25),
  }))
}

/** Scales a motif about its own centre to fill `size` units of the 100 box (at most `maxScale` times larger), then centres it. */
function fit(lines: ArtLine[], size: number, maxScale: number): ArtLine[] {
  const xs = lines.flatMap((l) => [l.x1, l.x2])
  const ys = lines.flatMap((l) => [l.y1, l.y2])
  const pad = Math.max(...lines.map((l) => l.width)) / 2
  const width = Math.max(...xs) - Math.min(...xs) + pad * 2
  const height = Math.max(...ys) - Math.min(...ys) + pad * 2
  const k = Math.min(size / width, size / height, maxScale)
  const cx = (Math.max(...xs) + Math.min(...xs)) / 2
  const cy = (Math.max(...ys) + Math.min(...ys)) / 2
  const at = (x: number, y: number): [number, number] => [round(50 + (x - cx) * k), round(50 + (y - cy) * k)]
  return lines.map((l) => {
    const [x1, y1] = at(l.x1, l.y1)
    const [x2, y2] = at(l.x2, l.y2)
    return { ...l, x1, y1, x2, y2, width: round(l.width * Math.min(k, 1.6)) }
  })
}

function rotate<T>(list: readonly T[], by: number): T[] {
  return list.map((_, i) => list[(i + by) % list.length])
}

/** The text of a title cut into at most `maxLines` lines of `maxChars` characters, with an ellipsis where it is cut. */
export function wrapTitle(title: string, maxChars: number, maxLines: number): string[] {
  const words = title.replace(/\s+/g, ' ').trim().split(' ').filter(Boolean)
  if (words.length === 0) return []
  const lines: string[] = []
  let current = ''
  const queue = words.flatMap((word) => {
    const letters = Array.from(word)
    const parts: string[] = []
    for (let i = 0; i < letters.length; i += maxChars) parts.push(letters.slice(i, i + maxChars).join(''))
    return parts
  })
  let cut = false
  for (let i = 0; i < queue.length; i++) {
    const word = queue[i]
    const next = current ? `${current} ${word}` : word
    if (Array.from(next).length <= maxChars) { current = next; continue }
    lines.push(current)
    current = word
    if (lines.length === maxLines) { cut = true; current = ''; break }
  }
  if (!cut && current) lines.push(current)
  if (cut || lines.length > maxLines) {
    const last = Array.from(lines[maxLines - 1] ?? '')
    lines.length = Math.min(lines.length, maxLines)
    lines[lines.length - 1] = (last.length >= maxChars ? last.slice(0, maxChars - 1).join('') : last.join('')) + '…'
  }
  return lines
}

export const ART_TITLE_CHARS = 17
export const ART_PLACE_CHARS = 28

function shorten(text: string, maxChars: number): string {
  const letters = Array.from(text.replace(/\s+/g, ' ').trim())
  return letters.length <= maxChars ? letters.join('') : letters.slice(0, maxChars - 1).join('').trimEnd() + '…'
}

/** The picture for a show. The id is the identity; with no id (a draft, a fixture) the title stands in. */
export function generatedShowArt(input: GeneratedArtInput): GeneratedArtSpec {
  const identity = input.id?.trim() || `title:${input.title.trim().toLowerCase()}`
  const seed = hashText(identity)
  const rng = seededRandom(seed)
  const ground = ART_GROUNDS[Math.floor(rng() * ART_GROUNDS.length)]
  const family: ArtFamily = (['count', 'count', 'fan', 'mark'] as const)[Math.floor(rng() * 4)]
  const rotation = round((rng() - 0.5) * 24)
  const lines = family === 'count' ? countMotif(rng) : family === 'fan' ? fanMotif(rng) : markMotif(rng)
  const place = [input.venue?.trim(), input.city?.trim()].filter(Boolean).join(', ')
  return {
    seed, ground, family, rotation, lines,
    titleLines: wrapTitle(input.title, ART_TITLE_CHARS, 2),
    place: shorten(place, ART_PLACE_CHARS),
  }
}

/** The label a screen reader hears (and the poster's `aria-label` on a card): what it is, which show, and that it is not a real poster. */
export function generatedArtLabel(title: string): string {
  const name = title.trim()
  return name ? `No poster available. Generated artwork for ${name}.` : 'No poster available. Generated artwork.'
}
