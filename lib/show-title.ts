// FT-0371: a suggestion for a show title that does not follow the naming convention (DESIGN "Show naming convention"):
//
//   Artist · Artist A & Artist B · Artist: Tour Name · Artist: Tour Name (Night 1) · Festival 2027 (Day 2)
//
// Advice only. This module answers with a text or with nothing; it never changes a title, and nothing that saves a show may call it to
// do so. Pure, client-safe and without a form, a request or a page behind it, so every editor and the importer can ask the same rules.
//
// It stays silent when in doubt, because a wrong suggestion costs more than a missing one:
//   - a tour name is only what the title itself calls a tour ("... Tour", "... Tour 2027", "... Tour 2.0", "... Tour Part 2"). "Aurora Vale Harbor Hall" may be a venue,
//     "Aurora Vale presents Prism" an event with a name of its own;
//   - an artist's name is only corrected to the name of the artist the lineup links to, never to one that merely looks alike;
//   - upper and lower case are the member's choice, and so is "b2b" or "x" between two names.
import type { SeriesType, ShowArtist } from '@/lib/types'

export interface TitleArtist {
  /** As billed on this show. */
  name: string
  headliner: boolean
  /** The name of the linked artist; null for an entry that is not linked. */
  linkedName?: string | null
}

export interface TitleDraft {
  title: string
  lineup: readonly TitleArtist[]
  /** The kind of group the show belongs to. A festival has its own name, so only the way its day is written is looked at. */
  groupType?: SeriesType | null
}

/** The lineup of a show form as the rules read it. */
export const titleLineup = (artists: readonly Pick<ShowArtist, 'artist' | 'position' | 'artist_id' | 'artist_name'>[]): TitleArtist[] =>
  artists.map((entry) => ({ name: entry.artist, headliner: entry.position === 'Headliner', linkedName: entry.artist_id ? entry.artist_name ?? entry.artist : null }))

/** The longest title a show can have (lib/validation.ts validateTitle). */
const TITLE_MAX = 100
/** A name as long as this can be recognized with one slip in it; in a shorter one, one letter makes another name. */
const SLIP_MIN = 6
/** A bill of more headliners than this is an event, not a tour. */
const TOUR_HEADLINERS = 3

/** What can follow "Tour" and still belong to its name: a year, "2.0", "II", "Part 2", "(Deluxe Edition)". A number of two digits says too little. */
const COUNT = '(?:\\d{1,2}|one|two|three|four|five|six|seven|II|III|IV|V|VI|VII|VIII|IX|X)'
const AGAIN = `(?:\\s+(?:19|20)\\d{2}|\\s+\\d\\.\\d|\\s+(?:[2-9]|II|III|IV|V|VI|VII|VIII|IX|X)|,?\\s+(?:part|pt\\.?|vol\\.?|volume|chapter|leg)\\s+${COUNT}|\\s+\\((?:[\\p{L}\\p{N}]+\\s+){1,3}(?:edition|version)\\)|\\s+(?:deluxe|extended|anniversary)\\s+edition)`
const TOUR = new RegExp(`(?:^|\\s)tour${AGAIN}{0,2}$`, 'iu')
/** "Tour", "Tour II": a tour without a name of its own. */
const ONLY_TOUR = new RegExp(`^tour${AGAIN}{0,2}$`, 'iu')
const YEAR = /\s(?:19|20)\d{2}$/
const NUMBER_WORDS = ['one', 'two', 'three', 'four', 'five', 'six', 'seven']
const NUMBER = `(\\d{1,2}|${NUMBER_WORDS.join('|')})`
const IN_BRACKETS = new RegExp(`^(.+?)\\s*[-–—:,|]?\\s*[([]\\s*(night|day)\\s+${NUMBER}\\s*[)\\]]$`, 'i')
const AFTER_MARK = new RegExp(`^(.+?)\\s*([-–—:,|])\\s*(night|day)\\s+${NUMBER}$`, 'i')
const AFTER_SPACE = new RegExp(`^(.+?)\\s+(night|day)\\s+${NUMBER}$`, 'i')

const tidy = (text: string) => text.normalize('NFC').trim().replace(/\s+/g, ' ')
/** Without accents and case, letter for letter, so that positions in it are positions in the text. */
const fold = (text: string) => [...text].map((letter) => letter.normalize('NFKD').replace(/\p{M}+/gu, '').toLowerCase().charAt(0) || letter).join('')
const same = (a: string, b: string) => fold(a) === fold(b)
const joined = (names: readonly string[]) => (names.length < 3 ? names.join(' & ') : `${names.slice(0, -1).join(', ')} & ${names.at(-1)}`)

/** Whether a text names this act, as whole words. */
const names = (act: string, text: string) => ` ${fold(text).replace(/[^\p{L}\p{N}]+/gu, ' ')} `.includes(` ${fold(act).replace(/[^\p{L}\p{N}]+/gu, ' ').trim() || '\n'} `)

/** One slip apart: a letter changed, missing or added, or two neighbors swapped. */
function oneSlip(first: string, second: string): boolean {
  const a = [...fold(first)], b = [...fold(second)]
  if (Math.min(a.length, b.length) < SLIP_MIN || a.join('') === b.join('')) return false
  let start = 0
  while (start < Math.min(a.length, b.length) && a[start] === b[start]) start += 1
  let end = 0
  while (end < Math.min(a.length, b.length) - start && a.at(-1 - end) === b.at(-1 - end)) end += 1
  const left = a.slice(start, a.length - end), right = b.slice(start, b.length - end)
  return (left.length <= 1 && right.length <= 1) || (left.length === 2 && right.length === 2 && left[0] === right[1] && left[1] === right[0])
}

/** The headliners a title starts with, in the title's own spelling and order, and what follows them. */
function leadingNames(text: string, names: readonly string[]): { written: string; names: string[]; rest: string } | null {
  const left = [...names].sort((a, b) => b.length - a.length)
  const found: string[] = []
  const starts = (part: string, name: string) => same(part.slice(0, name.length), name) && !/^[\p{L}\p{N}]/u.test(part.slice(name.length))
  let rest = text, kept = false
  for (;;) {
    const index = left.findIndex((name) => starts(rest, name))
    if (index < 0) return null
    const [name] = left.splice(index, 1)
    found.push(rest.slice(0, name.length))
    rest = rest.slice(name.length)
    const join = rest.match(/^(?:\s*,\s*(?:and\s+|&\s*)?|\s+(?:&|\+|and|x|b2b)\s+)/i)
    if (!join || !left.some((other) => starts(rest.slice(join[0].length), other))) break
    if (/\b(?:x|b2b)\b/i.test(join[0])) kept = true
    rest = rest.slice(join[0].length)
  }
  const written = text.slice(0, text.length - rest.length)
  return { written: kept ? written : joined(found), names: found, rest }
}

/** A title without its night or day, and that part as the convention writes it. */
function splitPart(text: string, headliners: readonly string[]): { base: string; part: string } {
  const made = (base: string, kind: string, number: string) => {
    const value = NUMBER_WORDS.indexOf(number.toLowerCase()) + 1 || Number(number)
    return { base, part: ` (${kind.charAt(0).toUpperCase()}${kind.slice(1).toLowerCase()} ${value})` }
  }
  const bracketed = text.match(IN_BRACKETS)
  if (bracketed) return made(bracketed[1], bracketed[2], bracketed[3])
  const onlyNames = (base: string) => headliners.length > 0 && leadingNames(base, headliners)?.rest === ''
  const marked = text.match(AFTER_MARK)
  // "Aurora Vale: Day One" can be a tour of that name.
  if (marked && !(marked[2] === ':' && onlyNames(marked[1]))) return made(marked[1], marked[3], marked[4])
  const spaced = marked ? null : text.match(AFTER_SPACE)
  // Without a mark it is a night or a day only after something that is complete: "Harbor Night 2" can be a name.
  if (spaced && (TOUR.test(spaced[1]) || YEAR.test(spaced[1]) || onlyNames(spaced[1]))) return made(spaced[1], spaced[2], spaced[3])
  return { base: text, part: '' }
}

/** The title with the linked headliner's real name where its artist is written with one slip; null when there is nothing to correct. */
function correctedArtist(text: string, headliners: readonly TitleArtist[]): string | null {
  const colon = text.indexOf(':')
  const artist = (colon < 0 ? text : text.slice(0, colon)).trim()
  const linked = headliners.filter((entry) => entry.linkedName).map((entry) => tidy(entry.linkedName!))
  if (linked.some((name) => same(name, artist))) return null
  const meant = linked.filter((name) => oneSlip(name, artist))
  return meant.length === 1 ? `${meant[0]}${colon < 0 ? '' : text.slice(colon)}` : null
}

/** The part before the night or day as the convention writes it, or unchanged. */
function conventional(text: string, headliners: readonly string[], everyone: readonly string[]): string {
  const lead = headliners.length > 0 ? leadingNames(text, headliners) : null
  if (lead) {
    const { written, rest } = lead
    if (!rest) return written
    const colon = rest.match(/^\s*:\s*(.+)$/)
    if (colon) return `${written}: ${colon[1]}`
    const tour = rest.match(/^(?:\s*[-–—|]\s+|\s+[-–—|]\s*|\s+presents?(?:\s*[-–—:]\s*|\s+)|\s+(?!(?:with|and|or|vs|versus|feat|ft|featuring|presents?|at|in|on|x|b2b)\b)(?=[\p{L}\p{N}]))(.+)$/iu)
    // Another mark or another act in the rest leaves open which part is the tour.
    const clear = tour && TOUR.test(tour[1]) && !ONLY_TOUR.test(tour[1]) && !/:|\s[-–—|]|[-–—|]\s/.test(tour[1]) && !everyone.some((name) => names(name, tour[1]))
    return clear ? `${written}: ${tour[1]}` : text
  }
  if (headliners.length === 0) {
    // Nobody is entered yet: only a title that itself separates the two is clear enough.
    const parts = everyone.length === 0 && !text.includes(':') ? text.split(/\s+[-–—|]\s+/) : []
    return parts.length === 2 && TOUR.test(parts[1]) && !ONLY_TOUR.test(parts[1]) ? `${parts[0]}: ${parts[1]}` : text
  }
  // A tour by its own name. Any word of a name in the title says that it names somebody in another way.
  if (!TOUR.test(text) || ONLY_TOUR.test(text) || headliners.length > TOUR_HEADLINERS || /:|\s[-–—|]\s|\bpresents?\b/i.test(text)) return text
  const words = new Set(fold(text).split(/[^\p{L}\p{N}]+/u).filter((word) => word.length > 2))
  const named = everyone.some((name) => fold(name).split(/[^\p{L}\p{N}]+/u).some((word) => word.length > 2 && [...words].some((other) => other === word || oneSlip(other, word))))
  return named || everyone.some((name) => names(name, text)) ? text : `${joined(headliners)}: ${text}`
}

/** The title the convention would have, when this one is clearly meant to be it but written another way; otherwise null. */
export function suggestShowTitle({ title, lineup, groupType }: TitleDraft): string | null {
  const original = tidy(title)
  if (!original) return null
  const named = lineup.filter((entry) => entry.name.trim())
  const billed = named.filter((entry) => entry.headliner)
  const whole = splitPart(original, []).base
  const corrected = groupType === 'festival' ? null : correctedArtist(whole, billed)
  const text = corrected ? corrected + original.slice(whole.length) : original
  // A corrected title carries the linked name, so that is the one to look for.
  const headliners = [...new Set(billed.map((entry) => tidy((corrected && entry.linkedName) || entry.name)))]
  if (!corrected && headliners.some((name) => same(name, original))) return null
  const { base, part } = splitPart(text, headliners)
  const answer = (groupType === 'festival' ? base : conventional(base, headliners, named.map((entry) => tidy(entry.name)))) + part
  return same(answer, original) || answer.length > TITLE_MAX ? null : answer
}
