// ---------------------------------------------------------------------------
// The picture for a show without an official poster (FT-0211, V2.1.4): a plain vertical placeholder on one of eight named,
// dark gradients, with the official Tally mark on its brand tile and the show's title and place. Pure and deterministic: the same
// show always gets the same gradient (from its id, or its title when it has none); no stored file, no network, no clock. It
// carries no caption: the screen-reader label says there is no poster. An official poster is never replaced or altered.
// The component that draws it is components/artwork/GeneratedShowArt.tsx. (The tally motifs of the first design were dropped
// after the owner's review.)
// ---------------------------------------------------------------------------

/** What the picture may be made from. Nothing else about a show (members, tickets, notes, money) ever reaches it. */
export interface GeneratedArtInput {
  id?: string | null
  title: string
  venue?: string | null
  city?: string | null
}

/**
 * The eight gradients, dark enough for white text in every theme. Names are the owner's review names. `accent` is the second colour
 * of the show's saved image (billing.ts), readable on the gradient; the placeholder itself does not use it.
 */
export const ART_GRADIENTS = [
  { name: 'Midnight Violet', from: '#2b1b6b', to: '#7a3fb5', accent: '#e2c9ff' },
  { name: 'Ember', from: '#7a1f1a', to: '#e0612c', accent: '#ffd08a' },
  { name: 'Deep Ocean', from: '#0b2e5c', to: '#1f8fa8', accent: '#8be9f2' },
  { name: 'Forest Night', from: '#0f3b2a', to: '#4f9a5e', accent: '#d3f58a' },
  { name: 'Rosewood', from: '#5c1a3a', to: '#c2506f', accent: '#ffc0d0' },
  { name: 'Dusk', from: '#3a2160', to: '#e07a5f', accent: '#ffc2a3' },
  { name: 'Slate Teal', from: '#1f2f3f', to: '#2f8f8b', accent: '#96f0dc' },
  { name: 'Plum Wine', from: '#3d1230', to: '#8a2f5f', accent: '#ffb3d6' },
] as const
export const ART_INK = '#FFFFFF'
export const ART_INK_QUIET = '#E8E8F4'

export interface GeneratedArtSpec {
  gradient: (typeof ART_GRADIENTS)[number]
  /** The title's lines, top first, and the size they are set at in the 120 by 160 drawing. */
  title: { size: number; lines: string[] }
  place: string
}

/** A small stable hash of text (FNV-1a), so the same show always lands on the same gradient. */
export function hashText(text: string): number {
  let hash = 2166136261
  for (let i = 0; i < text.length; i++) { hash ^= text.charCodeAt(i); hash = Math.imul(hash, 16777619) }
  return hash >>> 0
}

/** Break a title into at most maxLines lines of maxChars letters, never mid-word unless a word is longer than a line; the last line ends with an ellipsis when cut. */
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

/** The width of an average heavy Satoshi letter, as a part of its size. A wide script counts almost double. */
export const LETTER = 0.57
export const letterWidth = (text: string) => Array.from(text).reduce((sum, letter) => sum + (letter.codePointAt(0)! >= 0x2e80 ? 1.75 : 1), 0) * LETTER

/** Words in as few lines as fit `room` at this size, or null when one word alone is wider. Letter counts only: nothing is measured. */
export function wrapWords(words: readonly string[], size: number, room: number): string[] | null {
  const lines: string[] = []
  for (const word of words) {
    if (letterWidth(word) * size > room) return null
    const joined = lines.length > 0 ? `${lines.at(-1)} ${word}` : word
    if (lines.length > 0 && letterWidth(joined) * size <= room) lines[lines.length - 1] = joined
    else lines.push(word)
  }
  return lines
}

/** The drawing is 120 wide; the title keeps this much of it. */
const TITLE_ROOM = 104
export const ART_TITLE_LINES = 4
const TITLE_SMALLEST = 9
/** A longer title drops what follows its colon ("Night Orchard: Afterbloom Tour"): the full title is always beside the picture. */
const TITLE_LONG = 44
export const ART_PLACE_CHARS = 28

/** The title as large as it fits in four lines. One too long for the smallest size ends with an ellipsis. */
export function artTitle(title: string): { size: number; lines: string[] } {
  const whole = title.replace(/\s+/g, ' ').trim()
  const words = ((whole.length > TITLE_LONG && whole.split(':')[0].trim()) || whole).split(' ').filter(Boolean)
  for (let size = words.length < 3 ? 24 : 18; size >= TITLE_SMALLEST; size -= 0.5) {
    const lines = wrapWords(words, size, TITLE_ROOM)
    if (lines && lines.length <= ART_TITLE_LINES) return { size, lines }
  }
  return { size: TITLE_SMALLEST, lines: wrapTitle(words.join(' '), Math.floor(TITLE_ROOM / (TITLE_SMALLEST * LETTER)), ART_TITLE_LINES) }
}

function shorten(text: string, maxChars: number): string {
  const letters = Array.from(text.replace(/\s+/g, ' ').trim())
  return letters.length <= maxChars ? letters.join('') : letters.slice(0, maxChars - 1).join('').trimEnd() + '…'
}

/** The gradient of a show. The id is the identity; with no id (a draft, a fixture) the title stands in. */
export const artGradient = (id: string | null | undefined, title: string) =>
  ART_GRADIENTS[hashText(id?.trim() || `title:${title.trim().toLowerCase()}`) % ART_GRADIENTS.length]

/** A gradient's name as an id: `deep-ocean`. */
export const artGradientKey = ({ name }: (typeof ART_GRADIENTS)[number]) => name.replace(/\s+/g, '-').toLowerCase()

export function generatedShowArt(input: GeneratedArtInput): GeneratedArtSpec {
  const place = [input.venue?.trim(), input.city?.trim()].filter(Boolean).join(', ')
  return {
    gradient: artGradient(input.id, input.title),
    title: artTitle(input.title),
    place: shorten(place, ART_PLACE_CHARS),
  }
}

/** The label a screen reader hears: that there is no poster, and which show. */
export function generatedArtLabel(title: string): string {
  const name = title.trim()
  return name ? `No poster available for ${name}.` : 'No poster available.'
}
