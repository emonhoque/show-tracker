// Demo Mode only: the pictures on the demo's journal cards. The demo has no store for photos: its cards show the demo's own generated artwork
// (demo/art), under the file names that the rows of the seed carry (demo/journal-cards.mjs). The small picture of a whole card is drawn in the
// browser instead (components/journal/DemoPicture.tsx), because the demo's dates move forward every week.

/** One for each photo on the cards, in the order of the cards. A file belongs to one photo, so an artwork can be here more than once. */
export const DEMO_JOURNAL_PHOTOS = [
  'artists/aurora', 'artists/kestrel',
  'artists/aurora', 'artists/glass', 'artists/kestrel', 'artists/lowtide', 'posters/p09', 'merch/kestrel-flag',
  'artists/coral', 'artists/quiet', 'artists/kestrel', 'artists/static', 'artists/mira', 'artists/ondine', 'artists/marisol',
] as const

/** The file name of the photo at this place of the list. */
export const demoJournalFile = (at: number) => `d3300000-0000-4000-8000-${String(at + 1).padStart(12, '0')}`
const PATHS = new Map(DEMO_JOURNAL_PHOTOS.map((artwork, at) => [demoJournalFile(at), `/demo-art/${artwork}.webp`]))
export const demoJournalPhoto = (file: string): string | null => PATHS.get(file) ?? null
