// The picture an artist gets where there is none (FT-0140, FT-0201): their name, set large on one of the four fixed colorways the show
// artwork uses, chosen from the artist's id so it is always the same one. Pure: the lines and their size are worked out from letter
// counts, so nothing is measured in the browser and nothing shifts.
import { LETTER, wrapTitle, wrapWords } from '@/lib/artwork/generated-show-art'

/** The drawing is 100 wide; the name keeps this much of it, both ways. */
const ROOM = 84
export const NAME_LEADING = 0.98
const LARGEST = 26
const SMALLEST = 9

/** The name in as few, as large lines as fit the drawing. A name too long for the smallest size is cut with an ellipsis. */
export function nameLines(name: string): { size: number; lines: string[] } {
  const words = name.trim().split(/\s+/).filter(Boolean)
  for (let size = LARGEST; size >= SMALLEST; size -= 1) {
    const lines = wrapWords(words, size, ROOM)
    if (lines && lines.length * size * NAME_LEADING <= ROOM) return { size, lines }
  }
  return { size: SMALLEST, lines: wrapTitle(name, Math.floor(ROOM / (SMALLEST * LETTER)), Math.floor(ROOM / (SMALLEST * NAME_LEADING))) }
}

/** Up to two letters for a picture too small to read a name in: "Night Bureau" is NB, "The Slow Lanterns" is SL. */
export function nameInitials(name: string): string {
  const words = name.trim().replace(/^the\s+(?=\S)/i, '').split(/\s+/).map((word) => word.replace(/^[^\p{L}\p{N}]+/u, '')).filter(Boolean)
  return words.slice(0, 2).map((word) => Array.from(word)[0].toUpperCase()).join('') || Array.from(name.trim())[0] || '?'
}
