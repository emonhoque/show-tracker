// Draws one show on a canvas. The layout is chosen from what there is to show: a usable flyer is printed,
// otherwise the lineup is billed. Same input, flyer and format give the same drawing.
import { drawBilling } from './billing'
import { ARTWORK_FORMATS, type ArtworkFormatId } from './formats'
import type { ArtworkInput } from './input'
import { drawPrint, type Flyer } from './print'
import type { Pen } from './text'

export type ArtworkLayout = 'print' | 'billing'

export function renderArtwork(pen: Pen, input: ArtworkInput, formatId: ArtworkFormatId, flyer: Flyer | null): ArtworkLayout {
  const format = ARTWORK_FORMATS.find((candidate) => candidate.id === formatId)!
  if (flyer) {
    drawPrint(pen, input, format, flyer)
    return 'print'
  }
  drawBilling(pen, input, format)
  return 'billing'
}
