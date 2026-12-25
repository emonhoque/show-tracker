import { B612_Mono, Sacramento } from 'next/font/google'

// The Passport's own lettering, loaded where it is drawn only. Next.js downloads the fonts when the application is built and serves them
// itself, so no font file is kept in the repository and the browser asks nobody else for one. All four are under the SIL Open Font
// License. The booklet waits a moment for them before it is drawn (PassportBooklet.tsx), because the stamps are drawn on a canvas.
// The two faces of the stamps are in stamp-fonts.ts: a venue page draws one stamp and needs only those. It also says
// why none of them is preloaded.
export const passportMono = B612_Mono({ weight: '400', subsets: ['latin'], variable: '--pb-mono', display: 'swap', preload: false, adjustFontFallback: false })
export const signatureHand = Sacramento({ weight: '400', subsets: ['latin'], variable: '--pb-hand', display: 'swap', preload: false, adjustFontFallback: false })
