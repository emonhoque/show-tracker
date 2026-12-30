import { canvasFile } from '@/lib/artwork/canvas'
import { shareMade } from '@/lib/artwork/share'
import { drawPicture, type CardView } from './draw/card'
import { imageName } from './image-name'

// The finished pictures of a card.

const PREVIEW_WIDTH = 648
const IMAGE_WIDTH = 2160

/** The small picture that is saved with the card and stands in the gallery. */
export async function previewOf(view: CardView): Promise<Blob> {
  const file = await canvasFile(drawPicture({ ...view, hints: false }, PREVIEW_WIDTH), 'image/jpeg', 0.86)
  if (!file) throw new Error('This device could not make the picture of the card.')
  return file
}

/** The large picture for the member: the share sheet on a phone, a download elsewhere. */
export async function saveImage(view: CardView) {
  const file = await canvasFile(drawPicture({ ...view, hints: false }, IMAGE_WIDTH), 'image/jpeg', 0.92)
  if (!file) throw new Error('This device could not make the picture of the card.')
  return shareMade(file, imageName(view.facts))
}
