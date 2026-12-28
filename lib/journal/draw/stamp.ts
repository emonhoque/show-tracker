import { drawStamp, type StampFonts } from '@/components/passport/stamp-art'
import { loadStampArt } from '@/components/passport/stamp-designs'
import { stampSpec, type StampSpec } from '@/lib/passport-stamps'
import type { CardFacts } from '../document'
import { clamp } from './canvas'

// The venue's Passport stamp on a card: drawn by the Passport's own code, in the venue's own design, with the day at the venue, and always
// at the size it is shown or saved in.

let fonts: StampFonts = { sans: 'sans-serif', slab: 'serif' }
export function setStampFonts(named: StampFonts) { fonts = named; drawn.clear() }

const specOf = ({ venue, stamp }: CardFacts): StampSpec => stampSpec(`venue:${venue}`, stamp)
/** Loads the drawing of a card's stamp. */
export const loadStamp = (facts: CardFacts) => loadStampArt([specOf(facts).design])

const drawn = new Map<string, HTMLCanvasElement>()
/** The stamp at `scale` pixels for one of its 192 units, or null while its drawing is not here. */
export function stampPicture(facts: CardFacts, scale: number): HTMLCanvasElement | null {
  const spec = specOf(facts), step = Math.ceil(clamp(scale, 1, 8) * 2) / 2, key = [spec.design, facts.day, facts.venue, facts.city, facts.code, step].join('|')
  const made = drawn.get(key)
  if (made) return made
  const city = facts.city.split(',')[0]
  const work = drawStamp({ key, name: facts.venue, city, place: facts.city, code: facts.code, spec, shows: [{ id: key, slug: null, title: facts.showName, day: facts.day }], planned: false, page: 0 }, fonts, step)
  let state = work.next()
  while (!state.done) state = work.next()
  if (!state.value) return null
  if (drawn.size > 24) drawn.clear()
  drawn.set(key, state.value)
  return state.value
}
