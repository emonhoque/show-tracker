import { loadFaces, loadLettering } from '@/components/journal/fonts'
import { setFamilies } from '@/lib/journal/draw/type'
import { facesOf, loadPoster } from '@/lib/studio/draw/poster'
import { LOOKS } from '@/lib/studio/draw/stub'
import { actName, type FestivalDocument, type PosterDesign } from '@/lib/studio/festival'
import type { StubDocument, StubFacts } from '@/lib/studio/stub'

/** Every word on the poster, the location also in capitals, for the fonts that come in parts. */
export const lettersOf = ({ name, location = '', acts }: FestivalDocument) => `${name}${location}${location.toLocaleUpperCase('en-US')}${acts.map((act) => `${actName(act)}${act.label ?? ''}`).join('')}Untitled`

/** Everything a poster is drawn with: its design, the faces of the cards, and the faces only posters have. Fonts that do not come are replaced; a design that does not come is an error. */
export async function loadPosterWith(design: PosterDesign, text: string): Promise<void> {
  await Promise.all([loadPoster(design), loadLettering(text)])
  await loadOwn(facesOf(design), text)
}
/** The same for a ticket: the letters of the cards, and those of its design. */
export async function loadTicketWith({ design, note }: Pick<StubDocument, 'design' | 'note'>, facts: StubFacts): Promise<void> {
  const text = `${JSON.stringify(facts)}${note}`
  await Promise.all([loadLettering(text), loadOwn(LOOKS[design].faces ?? [], text).catch(() => {})])
}
async function loadOwn(own: readonly string[], text: string) {
  if (!own.length) return
  const { POSTER_FONTS } = await import('./posterFonts')
  setFamilies(POSTER_FONTS)
  await loadFaces(own, text)
}
