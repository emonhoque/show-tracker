// The document of a journal card: what the editor makes, the drawing reads and the server keeps. A card is a page of 1080 by 1350 units with
// pieces on it, from the lowest to the topmost. Colours are named by their role in the card, so that one choice changes all of them; a photo
// is named by its number; the stamp and every printed fact come from the card's facts. Pure, and without zod: the editor loads this file, the
// check of a document from outside is in layout.ts.

export const FORMAT = 1

/** The page in its own units. */
export const PAGE = { w: 1080, h: 1350, margin: 64 } as const

export const LIMITS = {
  /** The layout as JSON, in bytes. */
  layoutBytes: 64 * 1024,
  /** What is written on the back. */
  notes: 10_000,
  /** Photos a card keeps, the poster included. */
  photos: 12,
  /** Photos chosen at one time. */
  picked: 20,
  pieces: 160,
} as const

/** The show as the card knows it. Written by the server at every save, so that a card needs no show to be drawn. */
export interface CardFacts {
  showName: string
  /** YYYY-MM-DD, the day at the venue. */
  day: string
  venue: string
  city: string
  /** The code of the city, as in the Passport. */
  code: string
  artists: string[]
  /** The number of the venue's stamp design, or null where it has none. */
  stamp: number | null
}

/** Paper, ink, accent and a softer tone of the paper. */
export type Palette = [paper: string, ink: string, accent: string, soft: string]
/** A colour of the palette, `on` for what is readable on the accent, or a colour of its own (#rrggbb). */
export type ColorName = 'paper' | 'ink' | 'accent' | 'soft' | 'on' | (string & {})

/** A stretch of words in one look. */
export interface Run {
  t: string
  font?: string
  color?: ColorName
  b?: true
  i?: true
  /** Marker behind the words. */
  hl?: ColorName
}

export type Blend = 'normal' | 'multiply' | 'screen'

interface Placed {
  id: string
  /** The middle of the piece. */
  x: number
  y: number
  w: number
  h: number
  /** Degrees. */
  rot: number
  blend?: Blend
  /** The design that placed this piece; without it the member did. */
  of?: string
  /** The member locked it in its place. */
  locked?: true
}

export interface PhotoPiece extends Placed {
  kind: 'photo'
  /** Its place in the design: p1, p2 ... Without one the member put it there. */
  slot?: string
  photo: string | null
  zoom: number
  /** Which part shows, from 0 (left, top) to 1. */
  px: number
  py: number
  frame?: string
  shape?: string
  look?: string
  /** Seen through the letters of the text in this slot. */
  mask?: string
  /** The two colours of the looks "Two inks" and "Halftone". */
  inkOf?: ColorName
  tint?: ColorName
  /** Distance of the halftone's dots. */
  pitch?: number
}

export interface TextPiece extends Placed {
  kind: 'text'
  /** Its part in the design: name, date, venue, words ... Without one the member added it. */
  slot?: string
  runs: Run[]
  font: string
  color?: ColorName
  /** Size of free words. */
  size?: number
  /** Words in a place of the design find their size between `min` and `max`; `block` fills the place line by line. */
  fit?: 'shrink' | 'block'
  max?: number
  min?: number
  align?: 'left' | 'center' | 'right'
  va?: 't' | 'm' | 'b'
  /** Line height, in units of the size. */
  lh?: number
  caps?: true
  cols?: number
  /** A large first letter. */
  drop?: true
  fx?: 'label' | 'paper' | 'shadow'
  /** On a circle of this radius; `span` is the largest angle it takes, `flip` sets it along the lower half. */
  arc?: { r: number; span: number; flip?: true }
  /** What this place is for. Shown in the editor while it is empty, never in the picture. */
  hint?: string
  /** These letters are drawn by the photo that is seen through them. */
  cut?: true
  /** The member rewrote it: it no longer follows the show. */
  touched?: true
}

export interface MarkPiece extends Placed {
  kind: 'mark'
  name: string
  color?: ColorName
}

export interface StampPiece extends Placed {
  kind: 'stamp'
  /** On a piece of paper of its own: always, or only where the card's paper is dark. */
  ground?: 'always' | 'dark'
  /** Shown only while the text in this slot is empty. */
  unless?: string
}

/** A printed part of the design itself. */
export interface DecoPiece extends Placed {
  kind: 'deco'
  name: string
  color?: ColorName
  flat?: true
}

export type Piece = PhotoPiece | TextPiece | MarkPiece | StampPiece | DecoPiece

export interface CardLayout {
  format: typeof FORMAT
  /** Null for a card that began empty. */
  design: string | null
  colors: Palette
  /** The member chose the colours: another design keeps them. */
  ownColors?: true
  /** Instead of the design's own paper. */
  paper?: string
  /** Without the printed ground of the design. */
  bare?: true
  /** Every piece can be moved, also those that fill a place of the design. Another design puts them into its places again. */
  loose?: true
  pieces: Piece[]
  /** Which photo is the show's poster. */
  poster?: string
  /** The member's words for places the present design does not have. They come back with a design that has them. */
  words?: Record<string, Run[]>
}

/** The photos of a card, each once, in the order they lie on it. */
export function photoIdsOf(layout: Pick<CardLayout, 'pieces'>): string[] {
  const ids = new Set<string>()
  for (const piece of layout.pieces) if (piece.kind === 'photo' && piece.photo) ids.add(piece.photo)
  return [...ids]
}

export const wordsIn = (piece: Pick<TextPiece, 'runs'>): string => piece.runs.map((run) => run.t).join('')

/** The words of a card as they can be read out or searched, without the hints of empty places. */
export function textOf(layout: Pick<CardLayout, 'pieces'>): string[] {
  return layout.pieces.flatMap((piece) => (piece.kind === 'text' && wordsIn(piece).trim() ? [wordsIn(piece).replace(/\s+/g, ' ').trim()] : []))
}
