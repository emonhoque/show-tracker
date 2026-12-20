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

/** The eight gradients, dark enough for white text in every theme. Names are the owner's review names. */
export const ART_GRADIENTS = [
  { name: 'Midnight Violet', from: '#2b1b6b', to: '#7a3fb5' },
  { name: 'Ember', from: '#7a1f1a', to: '#e0612c' },
  { name: 'Deep Ocean', from: '#0b2e5c', to: '#1f8fa8' },
  { name: 'Forest Night', from: '#0f3b2a', to: '#4f9a5e' },
  { name: 'Rosewood', from: '#5c1a3a', to: '#c2506f' },
  { name: 'Dusk', from: '#3a2160', to: '#e07a5f' },
  { name: 'Slate Teal', from: '#1f2f3f', to: '#2f8f8b' },
  { name: 'Plum Wine', from: '#3d1230', to: '#8a2f5f' },
] as const
export const ART_INK = '#FFFFFF'
export const ART_INK_QUIET = '#E8E8F4'

export interface GeneratedArtSpec {
  gradient: (typeof ART_GRADIENTS)[number]
  titleLines: string[]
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

export const ART_TITLE_CHARS = 17
export const ART_PLACE_CHARS = 28

function shorten(text: string, maxChars: number): string {
  const letters = Array.from(text.replace(/\s+/g, ' ').trim())
  return letters.length <= maxChars ? letters.join('') : letters.slice(0, maxChars - 1).join('').trimEnd() + '…'
}

/** The picture for a show. The id is the identity; with no id (a draft, a fixture) the title stands in. */
export function generatedShowArt(input: GeneratedArtInput): GeneratedArtSpec {
  const identity = input.id?.trim() || `title:${input.title.trim().toLowerCase()}`
  const place = [input.venue?.trim(), input.city?.trim()].filter(Boolean).join(', ')
  return {
    gradient: ART_GRADIENTS[hashText(identity) % ART_GRADIENTS.length],
    titleLines: wrapTitle(input.title, ART_TITLE_CHARS, 3),
    place: shorten(place, ART_PLACE_CHARS),
  }
}

/** The label a screen reader hears: that there is no poster, and which show. */
export function generatedArtLabel(title: string): string {
  const name = title.trim()
  return name ? `No poster available for ${name}.` : 'No poster available.'
}
