import { z } from 'zod'
import { FORMAT, LIMITS, photoIdsOf, type CardFacts, type CardLayout } from './document'

// The check of a card's document from outside: the save route and the reading of an export use it. What the document means is in document.ts.
// A field this version does not know is left out, a value it cannot draw is refused.

export { FORMAT, LIMITS, PAGE, photoIdsOf, textOf, wordsIn } from './document'
export type { CardFacts, CardLayout, Piece, Run } from './document'

const name = z.string().regex(/^[a-z][a-z0-9-]{0,23}$/)
const color = z.string().regex(/^(paper|ink|accent|soft|on|#[0-9a-fA-F]{6}([0-9a-fA-F]{2})?)$/)
const hex = z.string().regex(/^#[0-9a-fA-F]{6}$/)
const between = (low: number, high: number) => z.number().min(low).max(high)
const yes = z.literal(true).optional()

const run = z.object({ t: z.string().max(LIMITS.notes), font: name.optional(), color: color.optional(), b: yes, i: yes, hl: color.optional() })
const runs = z.array(run).min(1).max(400)

const placed = {
  id: z.string().regex(/^[A-Za-z0-9-]{1,40}$/),
  x: between(-4000, 5000),
  y: between(-4000, 5000),
  w: between(1, 6000),
  h: between(1, 6000),
  rot: between(-720, 720),
  blend: z.enum(['normal', 'multiply', 'screen']).optional(),
  of: name.optional(),
  locked: yes,
}

const piece = z.discriminatedUnion('kind', [
  z.object({
    ...placed, kind: z.literal('photo'), slot: name.optional(), photo: z.uuid().nullable(), zoom: between(1, 20), px: between(0, 1), py: between(0, 1),
    frame: name.optional(), shape: name.optional(), look: name.optional(), mask: name.optional(), inkOf: color.optional(), tint: color.optional(),
    pitch: between(3, 60).optional(),
  }),
  z.object({
    ...placed, kind: z.literal('text'), slot: name.optional(), runs, font: name, color: color.optional(), size: between(4, 2000).optional(),
    fit: z.enum(['shrink', 'block']).optional(), max: between(4, 2000).optional(), min: between(4, 2000).optional(),
    align: z.enum(['left', 'center', 'right']).optional(), va: z.enum(['t', 'm', 'b']).optional(), lh: between(0.5, 4).optional(), caps: yes,
    cols: z.number().int().min(1).max(4).optional(), drop: yes, fx: z.enum(['label', 'paper', 'shadow']).optional(),
    arc: z.object({ r: between(1, 4000), span: between(0.01, 7), flip: yes }).optional(), hint: z.string().max(120).optional(), cut: yes, touched: yes,
  }),
  z.object({ ...placed, kind: z.literal('mark'), name, color: color.optional() }),
  z.object({ ...placed, kind: z.literal('stamp'), ground: z.enum(['always', 'dark']).optional(), unless: name.optional() }),
  z.object({ ...placed, kind: z.literal('deco'), name, color: color.optional(), flat: yes }),
])

/** The size of a layout as it is stored. */
export const layoutBytes = (layout: unknown): number => new TextEncoder().encode(JSON.stringify(layout)).length

export const cardLayoutSchema: z.ZodType<CardLayout> = z.object({
  format: z.literal(FORMAT),
  design: name.nullable(),
  colors: z.tuple([hex, hex, hex, hex]),
  ownColors: yes,
  paper: name.optional(),
  bare: yes,
  loose: yes,
  poster: z.uuid().optional(),
  pieces: z.array(piece).max(LIMITS.pieces),
  words: z.record(name, runs).optional(),
}).superRefine((layout, context) => {
  if (new Set(layout.pieces.map(({ id }) => id)).size !== layout.pieces.length) context.addIssue({ code: 'custom', message: 'Two pieces have the same number.' })
  if (photoIdsOf(layout).length > LIMITS.photos) context.addIssue({ code: 'custom', message: `A card holds ${LIMITS.photos} photos.` })
  if (layoutBytes(layout) > LIMITS.layoutBytes) context.addIssue({ code: 'custom', message: 'The card is too large.' })
})

export const cardNotesSchema = z.string().max(LIMITS.notes)

export const cardFactsSchema: z.ZodType<CardFacts> = z.object({
  showName: z.string(),
  day: z.iso.date(),
  venue: z.string(),
  city: z.string(),
  code: z.string(),
  artists: z.array(z.string()),
  stamp: z.number().int().nullable(),
})
