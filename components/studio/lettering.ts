import { loadFaces, loadLettering } from '@/components/journal/fonts'
import { setFamilies } from '@/lib/journal/draw/type'
import { facesOf, loadPoster } from '@/lib/studio/draw/poster'
import { actName, type FestivalDocument, type PosterDesign } from '@/lib/studio/festival'

/** Every word on the poster, for the fonts that come in parts. */
export const lettersOf = ({ name, acts }: FestivalDocument) => `${name}${acts.map((act) => `${actName(act)}${act.label ?? ''}`).join('')}Untitled`

/** Everything a poster is drawn with: its design, the faces of the cards, and the faces only posters have. Fonts that do not come are replaced; a design that does not come is an error. */
export async function loadPosterWith(design: PosterDesign, text: string): Promise<void> {
  await Promise.all([loadPoster(design), loadLettering(text)])
  const own = facesOf(design)
  if (!own.length) return
  const { POSTER_FONTS } = await import('./posterFonts')
  setFamilies(POSTER_FONTS)
  await loadFaces(own, text)
}
