import type { CardFacts, Palette } from '@/lib/journal/document'
import { hash } from '@/lib/journal/draw/canvas'

// A ticket stub (FT-0390): a keepsake drawn from what Show Tracker already knows about a show the member went to. Only the member's choices are kept,
// never a picture. It is no ticket: it has no code, no price and no seller, and it says "Ticket stub" where a ticket would admit somebody.

/**
 * The edition of the drawings (lib/studio/draw/stub.ts). A stub is drawn for good as it was when it was torn, so a design that was released never changes
 * within an edition: a new look is a new design or a new edition, and the drawing of the old one stays. tests/studio/drawings.test.mjs holds to it.
 */
export const STUB_FORMAT = 1
export const STUB_NOTE = 60

/** The show as a Journal card knows it, and which visit it was. */
export interface StubFacts extends CardFacts {
  /** The member's first show is 1. */
  no: number
  /** How many times they had been to this venue, this show included. 0 where the show has no venue. */
  visit: number
  /** The artist of this show they had seen most often, this show included; null while everybody was new. */
  again: { artist: string; times: number } | null
}

export const STUB_DESIGNS = ['office', 'poster', 'roll', 'club', 'press', 'thermal', 'vintage', 'rave', 'access', 'holo', 'transit', 'minimal'] as const
export type StubDesign = (typeof STUB_DESIGNS)[number]
/** Colour sets of each design. */
export const STUB_COLORS = 4

export interface StubDocument {
  format: typeof STUB_FORMAT
  design: StubDesign
  /** Which of the design's colour sets. */
  color: number
  /** A seat, a section or a few words, in the member's hand. */
  note: string
}
/** A stub from the moment it is torn: everything but the note is settled, with the colours it was printed in, some of them from the show's poster. */
export interface TornStub extends StubDocument { printed: Palette }

/** What a stub is counted from, one entry for each show the member went to. */
export interface Visit { showId: string; day: string; startsAt: string; venue: string | null; artists: ReadonlyArray<{ key: string; name: string }> }

/** Which visit each show was: its number, the times at its venue, and the artist seen most often by then. */
export function visitsOf(shows: readonly Visit[]): Map<string, Pick<StubFacts, 'no' | 'visit' | 'again'>> {
  const venues = new Map<string, number>(), seen = new Map<string, number>(), counted = new Map<string, Pick<StubFacts, 'no' | 'visit' | 'again'>>()
  const inOrder = [...shows].sort((a, b) => a.day.localeCompare(b.day) || a.startsAt.localeCompare(b.startsAt) || a.showId.localeCompare(b.showId))
  inOrder.forEach(({ showId, venue, artists }, i) => {
    const visit = venue ? (venues.get(venue) ?? 0) + 1 : 0
    if (venue) venues.set(venue, visit)
    let again: StubFacts['again'] = null
    for (const { key, name } of new Map(artists.map((artist) => [artist.key, artist])).values()) {
      const times = (seen.get(key) ?? 0) + 1
      seen.set(key, times)
      if (times > 1 && times > (again?.times ?? 0)) again = { artist: name, times }
    }
    counted.set(showId, { no: i + 1, visit, again })
  })
  return counted
}

/**
 * The stub a show has before the member changes anything. A venue always prints the same ticket and takes the next colour each time, so the stubs of one
 * venue belong together and no two of them in a row are the same.
 */
export function firstStub({ venue, showName, visit }: Pick<StubFacts, 'venue' | 'showName' | 'visit'>, hasPoster: boolean): StubDocument {
  const from = hash(venue || showName), designs = hasPoster ? STUB_DESIGNS : STUB_DESIGNS.filter((design) => design !== 'poster')
  return { format: STUB_FORMAT, design: designs[from % designs.length], color: ((from >>> 5) + Math.max(0, visit - 1)) % STUB_COLORS, note: '' }
}

const ENDINGS = ['th', 'st', 'nd', 'rd']
export const ordinal = (n: number) => `${n}${(n % 100 > 10 && n % 100 < 14) ? 'th' : ENDINGS[n % 10] ?? 'th'}`

/** What makes this stub different from the last one, in words: "3rd visit", "Fen, 2nd time". Nothing on a first visit with new artists. */
export const againWords = ({ visit, again }: Pick<StubFacts, 'visit' | 'again'>): string[] =>
  [...(visit > 1 ? [`${ordinal(visit)} visit`] : []), ...(again ? [`${again.artist}, ${ordinal(again.times)} time`] : [])]
