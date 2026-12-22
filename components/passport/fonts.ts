import { B612_Mono, Barlow_Condensed, Sacramento, Zilla_Slab } from 'next/font/google'

// The Passport's own lettering, loaded on its page only. Next.js downloads the fonts when the application is built and serves them
// itself, so no font file is kept in the repository and the browser asks nobody else for one. All four are under the SIL Open Font
// License. The booklet waits a moment for them before it is drawn (PassportBooklet.tsx), because the stamps are drawn on a canvas.
export const stampSans = Barlow_Condensed({ weight: '700', subsets: ['latin'], variable: '--pb-sans', display: 'swap' })
export const stampSlab = Zilla_Slab({ weight: '700', subsets: ['latin'], variable: '--pb-slab', display: 'swap' })
export const passportMono = B612_Mono({ weight: '400', subsets: ['latin'], variable: '--pb-mono', display: 'swap', adjustFontFallback: false })
export const signatureHand = Sacramento({ weight: '400', subsets: ['latin'], variable: '--pb-hand', display: 'swap', adjustFontFallback: false })
