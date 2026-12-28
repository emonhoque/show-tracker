import { canvasFile } from '@/lib/artwork/canvas'
import { shareOrDownload } from '@/lib/artwork/share'
import type { CardFacts } from './document'
import { drawPicture, type CardView } from './draw/card'

// The finished pictures of a card.

const PREVIEW_WIDTH = 648
const IMAGE_WIDTH = 2160

/** The small picture that is saved with the card and stands in the gallery. */
export async function previewOf(view: CardView): Promise<Blob> {
  const file = await canvasFile(drawPicture({ ...view, hints: false }, PREVIEW_WIDTH), 'image/jpeg', 0.86)
  if (!file) throw new Error('This device could not make the picture of the card.')
  return file
}

export const imageName = ({ showName, day }: Pick<CardFacts, 'showName' | 'day'>) =>
  `${showName.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'card'}-${day}.jpg`

/** The large picture for the member: the share sheet on a phone, a download elsewhere. */
export async function saveImage(view: CardView): Promise<'shared' | 'cancelled' | 'downloaded'> {
  const file = await canvasFile(drawPicture({ ...view, hints: false }, IMAGE_WIDTH), 'image/jpeg', 0.92)
  if (!file) throw new Error('This device could not make the picture of the card.')
  return shareOrDownload(file, imageName(view.facts))
}
