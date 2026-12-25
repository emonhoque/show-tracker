import { Barlow_Condensed, Zilla_Slab } from 'next/font/google'

// The lettering of the stamps themselves, for the booklet and for one stamp on a venue page (fonts.ts has the licence and the rest).
// Not preloaded: Next.js would preload all of the Passport's lettering on every venue page, with or without a stamp. Whoever draws a
// stamp asks for its fonts first (document.fonts.load), so they arrive before the drawing all the same.
export const stampSans = Barlow_Condensed({ weight: '700', subsets: ['latin'], variable: '--pb-sans', display: 'swap', preload: false })
export const stampSlab = Zilla_Slab({ weight: '700', subsets: ['latin'], variable: '--pb-slab', display: 'swap', preload: false })

export const STAMP_FONTS = { sans: stampSans.style.fontFamily, slab: stampSlab.style.fontFamily }
/** The stamps are drawn with the fonts there are after this long; those not here yet are then the system's. */
const FONT_WAIT = 1500

/** Asks for the lettering of the stamps, and of `others` drawn with them, and waits for it a moment. Never fails. */
export const stampLettering = (others: readonly { style: { fontFamily: string } }[] = []) => Promise.race([
  Promise.allSettled([
    ...Object.values(STAMP_FONTS).map((family) => document.fonts.load(`700 20px ${family}`, 'AŁ')),
    ...others.map(({ style }) => document.fonts.load(`400 20px ${style.fontFamily}`)),
  ]),
  new Promise((resolve) => setTimeout(resolve, FONT_WAIT)),
])
