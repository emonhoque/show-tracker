import { Anton, Archivo, Courier_Prime, Covered_By_Your_Grace, DM_Mono, Instrument_Serif, Newsreader, Reenie_Beanie, Syne } from 'next/font/google'
import { setStampFonts } from '@/lib/journal/draw/stamp'
import { FACES, fontOf, forgetMeasures, letteringCame, setFamilies } from '@/lib/journal/draw/type'
import { STAMP_FONTS, stampLettering } from '@/components/passport/stamp-fonts'

// The lettering of the journal cards. Next.js downloads the fonts when the application is built and serves them itself; all of them are under
// the SIL Open Font License. Not preloaded: only a page that draws cards asks for them, and only for the letters it needs.
const archivo = Archivo({ weight: 'variable', axes: ['wdth'], subsets: ['latin'], display: 'swap', preload: false, adjustFontFallback: false })
const anton = Anton({ weight: '400', subsets: ['latin'], display: 'swap', preload: false, adjustFontFallback: false })
const syne = Syne({ weight: '800', subsets: ['latin'], display: 'swap', preload: false, adjustFontFallback: false })
const instrument = Instrument_Serif({ weight: '400', style: ['normal', 'italic'], subsets: ['latin'], display: 'swap', preload: false, adjustFontFallback: false })
const newsreader = Newsreader({ weight: 'variable', style: ['normal', 'italic'], subsets: ['latin'], display: 'swap', preload: false, adjustFontFallback: false })
const courier = Courier_Prime({ weight: ['400', '700'], subsets: ['latin'], display: 'swap', preload: false, adjustFontFallback: false })
const mono = DM_Mono({ weight: '400', subsets: ['latin'], display: 'swap', preload: false, adjustFontFallback: false })
const pen = Reenie_Beanie({ weight: '400', subsets: ['latin'], display: 'swap', preload: false, adjustFontFallback: false })
const marker = Covered_By_Your_Grace({ weight: '400', subsets: ['latin'], display: 'swap', preload: false, adjustFontFallback: false })

/** The typed label on the crate, which is no picture. */
export const typedLabel = courier.className

const FAMILIES = {
  wide: archivo, narrow: archivo, anton, syne, display: instrument, book: newsreader, typed: courier, mono, pen, marker,
}
/** After this long a card is drawn with the fonts that are here. */
const FONT_WAIT_MS = 6000

const within = (work: Promise<unknown>) => Promise.race([work.catch(() => {}), new Promise((resolve) => setTimeout(resolve, FONT_WAIT_MS))])

let named = false
function nameFamilies() {
  if (named) return
  named = true
  const satoshi = getComputedStyle(document.body).getPropertyValue('--font-satoshi').trim()
  setFamilies({ clean: satoshi || 'sans-serif', ...Object.fromEntries(Object.entries(FAMILIES).map(([id, font]) => [id, font.style.fontFamily])) })
  setStampFonts(STAMP_FONTS)
}

/** Loads the lettering of a card before it is drawn, for the letters in `text`. Never fails: a font that does not come is replaced by Satoshi. */
export async function loadLettering(text: string): Promise<void> {
  nameFamilies()
  await loadFonts(text, FACES.flatMap(({ id, bold, weight, italic }) => [fontOf(id, 40), ...(bold !== weight ? [fontOf(id, 40, true)] : []), ...(italic ? [fontOf(id, 40, false, true)] : [])]), stampLettering())
}
/** The same for faces that are not offered for cards, after their families were named. */
export const loadFaces = (ids: readonly string[], text: string) => loadFonts(text, ids.map((id) => fontOf(id, 40)))

async function loadFonts(text: string, fonts: readonly string[], others?: Promise<unknown>) {
  const letters = `${[...new Set(`${text}${text.toLocaleUpperCase('en-US')}`)].join('')}AZaz09·…`
  const missing = fonts.filter((font) => !document.fonts.check(font, letters))
  // What was measured while a font was missing has the widths of another one, so each arrival begins anew. One that comes after the wait finds pictures already drawn.
  let waiting = true
  await within(Promise.all([others, ...missing.map((font) => document.fonts.load(font, letters).then(() => { if (waiting) forgetMeasures(); else letteringCame() }))]))
  waiting = false
}
