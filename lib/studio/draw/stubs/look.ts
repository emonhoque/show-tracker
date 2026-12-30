import type { Palette } from '@/lib/journal/document'
import type { Pen, Picture } from '@/lib/journal/draw/canvas'
import type { Grain } from '@/lib/journal/draw/paper'
import { againWords, type StubDocument, type StubFacts, type TornStub } from '../../stub'

// What a ticket design is: its paper, its four sets of colors, and how its two parts are printed. Everything is given in units of the ticket.

export const STUB = { w: 1200, h: 520 } as const
export const DOOR = { w: 340, h: 520 } as const
/** Room around a part for its torn edge and its shadow. */
export const EDGE = 30

export interface StubView { document: StubDocument & Partial<Pick<TornStub, 'printed'>>; facts: StubFacts; /** The show's poster, where it has one and it is here. */ poster: Picture | null }
export interface Ink { paper: string; ink: string; accent: string; soft: string }
export interface Look {
  name: string
  grain: Grain
  strength: number
  colors: readonly [Palette, Palette, Palette, Palette]
  /** Corners at the far end: rounded, or bitten out as on a ticket from a roll. */
  corner: number
  bitten?: true
  /** Where the member's note is written: middle, size and turn. */
  note: readonly [cx: number, cy: number, w: number, h: number, turn: number]
  /** Faces that no card has; they are fetched with the first ticket in this design. */
  faces?: readonly string[]
  stub: (x: Pen, view: StubView, ink: Ink) => void
  door: (x: Pen, view: StubView, ink: Ink) => void
}

export const number = ({ no }: StubFacts) => `No. ${String(no).padStart(3, '0')}`
export const countLine = (facts: StubFacts, between = '  ·  ') => [number(facts), ...againWords(facts)].join(between)
