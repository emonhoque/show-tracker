import { canvasFile } from '@/lib/artwork/canvas'
import { shareOrDownload } from '@/lib/artwork/share'
import { canvasOf, penOf } from '@/lib/journal/draw/canvas'
import { mix } from '@/lib/journal/draw/color'
import { imageName } from '@/lib/journal/image'
import { posterPicture } from './draw/poster'
import { colorsOf, ticketPicture, type StubView } from './draw/stub'
import type { FestivalDocument } from './festival'

// The large pictures for the member. They are drawn when they are asked for and handed over; none of them is stored or sent anywhere.

const POSTER_WIDTH = 2160
const STUB_WIDTH = 2520
const named = (name: string, day: string, end: string) => imageName({ showName: name, day }).replace(/\.jpg$/, end)

async function hand(canvas: HTMLCanvasElement, type: 'image/jpeg' | 'image/png', name: string) {
  const file = await canvasFile(canvas, type, 0.93)
  // A phone has little memory for pictures of this size.
  canvas.width = canvas.height = 0
  if (!file) throw new Error('This device could not make the picture.')
  return shareOrDownload(file, name)
}
export const savePoster = (festival: FestivalDocument) =>
  hand(posterPicture(festival, POSTER_WIDTH), 'image/jpeg', named(festival.name || 'dream festival', 'lineup', '.jpg'))

/** On a ground in its own colour, which every app shows as it is; or cut out, with the torn edge and nothing around it. */
export function saveStub(view: StubView, cutOut: boolean) {
  const { showName, day } = view.facts, picture = ticketPicture(view, 'stub', STUB_WIDTH)
  if (cutOut) return hand(picture, 'image/png', named(showName, day, '-stub.png'))
  const canvas = canvasOf(STUB_WIDTH + 240, Math.round((STUB_WIDTH + 240) * 0.625)), x = penOf(canvas), { paper, accent } = colorsOf(view)
  x.fillStyle = mix(mix(accent, paper, 0.35), '#1a1714', 0.35)
  x.fillRect(0, 0, canvas.width, canvas.height)
  x.drawImage(picture, 120, (canvas.height - picture.height) / 2)
  picture.width = picture.height = 0
  return hand(canvas, 'image/jpeg', named(showName, day, '-stub.jpg'))
}
