// How a venue's name is broken into lines on a Passport stamp: short names as large as they fit, long ones on up to three lines, and a name
// no size can hold broken inside its longest word and ended with an ellipsis. Pure: the caller measures the text.

export interface NameRoom {
  /** Width of the first and the last line. */
  first: number
  last: number
  /** The largest size, and the largest for a name on one line. */
  max: number
  maxOne: number
  /** Height the lines may take together. */
  height: number
}
export interface NameLayout { size: number; lines: string[] }

/** Width of a text at size 1. */
export type Measure = (text: string) => number

/** Below this many page units a name is broken instead of made smaller still. */
export const SMALLEST_NAME = 11.5
const CAP = 0.7

const segmenter = typeof Intl !== 'undefined' && 'Segmenter' in Intl ? new Intl.Segmenter('en', { granularity: 'grapheme' }) : null
/** What a reader sees as single characters: an accent or an emoji sequence stays whole. */
export const graphemes = (text: string): string[] => (segmenter ? [...segmenter.segment(text)].map((part) => part.segment) : Array.from(text))

/** Scripts whose letters are drawn one by one without harm. Any other (Arabic, Hebrew, Devanagari, Thai) is drawn as a whole. */
export const drawsByLetter = (text: string) => /^[\p{Script=Common}\p{Script=Inherited}\p{Script=Latin}\p{Script=Cyrillic}\p{Script=Greek}\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]*$/u.test(text)

const IDEOGRAPHS = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u

/** One line of plain text: no control or direction characters, single spaces, never empty. */
export const plainName = (text: string) => text.replace(/[\p{Cc}\p{Cf}]/gu, (mark) => (mark === '\u200d' ? mark : ' ')).replace(/\s+/gu, ' ').trim() || 'Unnamed venue'

const sizeFor = (lines: number, height: number) => height / (lines - 1 + CAP)

export function layoutName(text: string, measure: Measure, room: NameRoom): NameLayout {
  const { first, last, max, maxOne, height } = room
  // Chinese and Japanese are written without spaces: they may break between any two characters.
  const spaced = text.includes(' ')
  const parts = spaced || !IDEOGRAPHS.test(text) ? text.split(' ') : graphemes(text)
  const join = (words: string[]) => words.join(spaced ? ' ' : '')
  const width = (line: string) => Math.max(measure(line), 0.001)

  const one: NameLayout = { size: Math.min(maxOne, sizeFor(1, height), first / width(text)), lines: [text] }
  let two: NameLayout = { size: 0, lines: [] }
  let uneven = Infinity
  for (let i = 1; i < parts.length && parts.length <= 40; i++) {
    const a = join(parts.slice(0, i)), b = join(parts.slice(i))
    const size = Math.min(max, sizeFor(2, height), first / width(a), last / width(b))
    // Of two breaks at the same size, the one with the more even lines.
    const difference = Math.abs(width(a) - width(b))
    if (b !== '&' && (size > two.size + 0.01 || (size > two.size - 0.01 && difference < uneven))) { two = { size, lines: [a, b] }; uneven = difference }
  }
  let best = two.size > one.size * (spaced ? 1.12 : 1.5) ? two : one
  if (best.size < 15 && parts.length > 2 && parts.length <= 40) {
    let three: NameLayout = { size: 0, lines: [] }
    for (let i = 1; i < parts.length - 1; i++) {
      for (let j = i + 1; j < parts.length; j++) {
        const lines = [join(parts.slice(0, i)), join(parts.slice(i, j)), join(parts.slice(j))]
        const size = Math.min(max, sizeFor(3, height), first / width(lines[0]), (first + last) / 2 / width(lines[1]), last / width(lines[2]))
        if (size > three.size + 0.01) three = { size, lines }
      }
    }
    if (three.size > best.size * 1.08) best = three
  }
  return best.size >= SMALLEST_NAME ? best : broken(text, measure, room)
}

/** The smallest size, lines filled to their width, long words broken with a hyphen, the rest behind an ellipsis. */
function broken(text: string, measure: Measure, { first, last, height }: NameRoom): NameLayout {
  const size = SMALLEST_NAME
  const count = Math.max(1, Math.min(3, Math.floor(height / size - CAP + 1.0001)))
  const lines: string[] = []
  let rest = graphemes(text)
  for (let n = 0; n < count && rest.length > 0; n++) {
    const width = (n === 0 ? first : n === count - 1 ? last : (first + last) / 2) / size
    const fits = (letters: string[], tail = '') => measure(letters.join('').trimEnd() + tail) <= width
    if (fits(rest)) { lines.push(rest.join('')); break }
    const final = n === count - 1
    let length = rest.length - 1
    while (length > 1 && !fits(rest.slice(0, length), final ? '…' : '-')) length -= 1
    if (final) { lines.push(rest.slice(0, length).join('').trimEnd() + '…'); break }
    const space = rest.slice(0, length + 1).lastIndexOf(' ')
    if (space > length * 0.45) { lines.push(rest.slice(0, space).join('')); rest = rest.slice(space + 1); continue }
    const letters = /^[\p{Script=Latin}\p{Script=Cyrillic}\p{Script=Greek}]/u.test(rest[length - 1]) && /^\p{L}/u.test(rest[length])
    lines.push(rest.slice(0, length).join('').trimEnd() + (letters ? '-' : ''))
    rest = rest.slice(length)
    if (rest[0] === ' ') rest = rest.slice(1)
  }
  return { size, lines }
}

/** A name for one curved line: as large as fits, then shortened with an ellipsis at the smallest size. */
export function layoutArc(text: string, measure: Measure, length: number, max: number, smallest = 9.5): { size: number; text: string } {
  const size = Math.min(max, length / Math.max(measure(text), 0.001))
  if (size >= smallest) return { size, text }
  const letters = graphemes(text)
  let keep = letters.length - 1
  while (keep > 1 && measure(letters.slice(0, keep).join('').trimEnd() + '…') * smallest > length) keep -= 1
  return { size: smallest, text: letters.slice(0, keep).join('').trimEnd() + '…' }
}

/** The place of a name in a stamp's design: its room, how many lines it may take, and the height of a capital letter at size 1. */
export interface NameSlot extends NameRoom { lines: number; cap: number }

/**
 * A name in its place: of all ways to break it between words, the largest letters with fairly even lines, and a line more only when that is
 * clearly larger. A name that would be too small to read is laid out by `layoutName` instead, which can break words and shorten it.
 */
export function layoutSlot(text: string, measure: Measure, slot: NameSlot): NameLayout {
  const words = text.split(' ')
  let best = { size: 0, lines: [text], score: 0 }
  const attempt = (lines: string[]) => {
    const n = lines.length, wide = lines.map((line) => Math.max(measure(line), 0.001)), even = 0.8 + 0.2 * Math.min(...wide) / Math.max(...wide)
    let size = Math.min(n === 1 ? slot.maxOne : slot.max, slot.height / ((n - 1) * 0.98 + slot.cap))
    wide.forEach((width, i) => { size = Math.min(size, (n === 1 ? (slot.first + slot.last) / 2 : slot.first + (slot.last - slot.first) * i / (n - 1)) / width) })
    const score = size * even
    if (score > best.score * (n > best.lines.length ? 1.08 : 1)) best = { size, lines, score }
  }
  const split = (from: number, left: number, lines: string[]) => {
    if (left === 1) { attempt([...lines, words.slice(from).join(' ')]); return }
    for (let i = from + 1; i <= words.length - left + 1; i++) split(i, left - 1, [...lines, words.slice(from, i).join(' ')])
  }
  if (words.length <= 40) for (let n = 1; n <= Math.min(slot.lines, words.length); n++) split(0, n, [])
  return best.size >= SMALLEST_NAME ? { size: best.size, lines: best.lines } : layoutName(text, measure, slot)
}
