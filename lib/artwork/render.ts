// Draws one show on a canvas. The layout is chosen from what there is to show: a usable flyer is printed,
// otherwise the lineup is billed. Same input and flyer give the same drawing.
import { drawBilling } from './billing'
import type { ArtworkInput } from './input'
import { drawPrint, type Flyer } from './print'
import type { Pen } from './text'

export type ArtworkLayout = 'print' | 'billing'

export function renderArtwork(pen: Pen, input: ArtworkInput, flyer: Flyer | null): ArtworkLayout {
  if (flyer) {
    drawPrint(pen, input, flyer)
    return 'print'
  }
  drawBilling(pen, input)
  return 'billing'
}
