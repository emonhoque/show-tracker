import { Barlow_Condensed, Zilla_Slab } from 'next/font/google'

// The lettering of the stamps themselves, for the booklet and for one stamp on a venue page (fonts.ts has the licence and the rest).
// Not preloaded: Next.js would preload all of the Passport's lettering on every venue page, with or without a stamp. Whoever draws a
// stamp asks for its fonts first (document.fonts.load), so they arrive before the drawing all the same.
export const stampSans = Barlow_Condensed({ weight: '700', subsets: ['latin'], variable: '--pb-sans', display: 'swap', preload: false })
export const stampSlab = Zilla_Slab({ weight: '700', subsets: ['latin'], variable: '--pb-slab', display: 'swap', preload: false })
