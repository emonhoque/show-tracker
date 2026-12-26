// The drawings of the Passport stamps (FT-0382): 102 designs the owner chose from 250, each a list of shapes and of places for words, in the
// square StampOp describes. They were drawn once and are data now (designs/*.json, a design in the file of its place in STAMP_DESIGNS modulo
// eight), so a venue page loads one small file instead of all of them.

import { STAMP_DESIGNS } from '@/lib/passport-stamps'

type Lettering = {
  /** Largest size. */
  s: number
  /** Face: s is Barlow Condensed, z is Zilla Slab. */
  f: 's' | 'z'
  /** Letter spacing, in letter heights. */
  sp: number
  /** Cut out of what is already printed. */
  c?: 1
  /** Degrees. */
  rot?: number
}
/** One step of a drawing, around 0,0 in a square of about 212. Words in braces are filled from the stamp: {name}, {city}, {code}, {date}… */
export type StampOp =
  | { k: 'f'; d: string; c?: 1 } // a filled shape
  | { k: 'l'; d: string; w: number; c?: 1; e?: 'round'; a?: number[] } // a line; w is its width, e its ends, a its dashes
  | { k: '('; x: number; y: number; r: number; s: number } // moved, turned and scaled until ')'
  | { k: '['; d: string } // only inside this shape until ')'
  | { k: ')' }
  | ({ k: 't'; x: number; y: number; r: number; v: string } & Lettering) // one line, at most r wide
  | ({ k: 'n'; x: number; y: number; r: number; r2: number; h: number; L: number; s2?: number } & Lettering) // the venue's name, on up to L lines
  | ({ k: 'a'; x: number; y: number; rx: number; ry: number; r: number; v: string; b?: 0 | 1 } & Lettering) // on an ellipse, over at most r degrees; b at its foot

export interface StampArt {
  /** The form of the stamp: the number of the step that draws it, or a path of its own. */
  outline: number | string
  ops: StampOp[]
}
type Designs = Record<string, StampArt>

const FILES: readonly (() => Promise<{ default: unknown }>)[] = [
  () => import('./designs/0.json'), () => import('./designs/1.json'), () => import('./designs/2.json'), () => import('./designs/3.json'),
  () => import('./designs/4.json'), () => import('./designs/5.json'), () => import('./designs/6.json'), () => import('./designs/7.json'),
]
const fileOf = new Map(STAMP_DESIGNS.map(({ id }, index) => [id, index % FILES.length]))
const loaded = new Map<number, StampArt>()

/** Reads the drawings of these designs. Never fails: a stamp whose drawing did not arrive is left out, like one the browser cannot draw. */
export async function loadStampArt(designs: Iterable<number>): Promise<void> {
  const files = new Set([...designs].filter((id) => !loaded.has(id)).flatMap((id) => fileOf.get(id) ?? []))
  await Promise.all([...files].map(async (file) => {
    try {
      for (const [id, art] of Object.entries((await FILES[file]()).default as Designs)) loaded.set(Number(id), art)
    } catch (error) { console.error('The stamp drawings could not be loaded:', error) }
  }))
}

export const stampArt = (design: number): StampArt | undefined => loaded.get(design)

/** The form of a stamp as a path, in the drawing's own square. */
export function stampOutline(art: StampArt): string {
  if (typeof art.outline === 'string') return art.outline
  const step = art.ops[art.outline]
  return 'd' in step ? step.d : ''
}
