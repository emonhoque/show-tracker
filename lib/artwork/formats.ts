// Output sizes. `safeTop` and `safeBottom` bound everything that is read; on a story they keep text clear of
// the platform's own controls. The export has its own fixed styling and ignores the application theme.

export const ARTWORK_FORMATS = [
  { id: 'portrait', label: 'Portrait', width: 1080, height: 1350, safeTop: 52, safeBottom: 48 },
  { id: 'square', label: 'Square', width: 1080, height: 1080, safeTop: 52, safeBottom: 48 },
  { id: 'story', label: 'Story', width: 1080, height: 1920, safeTop: 250, safeBottom: 320 },
] as const

export type ArtworkFormat = (typeof ARTWORK_FORMATS)[number]
export type ArtworkFormatId = ArtworkFormat['id']
export const DEFAULT_ARTWORK_FORMAT: ArtworkFormatId = 'portrait'
/** The one size of a show image. Recap offers all three. */
export const SHOW_IMAGE_FORMAT = ARTWORK_FORMATS[0]
