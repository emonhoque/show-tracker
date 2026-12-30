import { Big_Shoulders_Stencil, Bowlby_One, Caprasimo, Chango, Climate_Crisis, Fraunces, Josefin_Sans, Michroma, Monoton, New_Rocker, Poiret_One, VT323, Yeseva_One } from 'next/font/google'

// The lettering of the festival posters and the ticket stubs that no card has, all of it under the SIL Open Font License. This file is loaded with the first one that needs
// one of them, and then only the fonts of the designs that are drawn are fetched, 8 to 21 KB each.
const stencil = Big_Shoulders_Stencil({ weight: '800', subsets: ['latin'], display: 'swap', preload: false, adjustFontFallback: false })
const melt = Climate_Crisis({ weight: '400', subsets: ['latin'], display: 'swap', preload: false, adjustFontFallback: false })
const warm = Caprasimo({ weight: '400', subsets: ['latin'], display: 'swap', preload: false, adjustFontFallback: false })
const techno = Michroma({ weight: '400', subsets: ['latin'], display: 'swap', preload: false, adjustFontFallback: false })
const groove = Chango({ weight: '400', subsets: ['latin'], display: 'swap', preload: false, adjustFontFallback: false })
const tubes = Monoton({ weight: '400', subsets: ['latin'], display: 'swap', preload: false, adjustFontFallback: false })
const gothic = New_Rocker({ weight: '400', subsets: ['latin'], display: 'swap', preload: false, adjustFontFallback: false })
const deco = Poiret_One({ weight: '400', subsets: ['latin'], display: 'swap', preload: false, adjustFontFallback: false })
const orbit = Josefin_Sans({ weight: '700', subsets: ['latin'], display: 'swap', preload: false, adjustFontFallback: false })
const bloom = Yeseva_One({ weight: '400', subsets: ['latin'], display: 'swap', preload: false, adjustFontFallback: false })
const receipt = VT323({ weight: '400', subsets: ['latin'], display: 'swap', preload: false, adjustFontFallback: false })
const block = Bowlby_One({ weight: '400', subsets: ['latin'], display: 'swap', preload: false, adjustFontFallback: false })
const soft = Fraunces({ weight: '600', subsets: ['latin'], display: 'swap', preload: false, adjustFontFallback: false })

export const POSTER_FONTS: Record<string, string> = Object.fromEntries(Object.entries({ stencil, melt, warm, techno, groove, tubes, gothic, deco, orbit, bloom, receipt, block, soft }).map(([id, font]) => [id, font.style.fontFamily]))
