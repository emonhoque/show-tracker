// Browser side of the profile card (FT-0213): load Satoshi, the member's photo and the chosen shows' posters through the same-origin image proxy
// (lib/artwork/create.ts loadFlyer), draw, and encode a PNG. Nothing is uploaded or stored; the file goes only to the share sheet or a download.
import { drawToFile, withCanvas } from '../canvas'
import { loadFlyer, loadFontFamily } from '../create'
import type { RecapColors } from '../recap/colors'
import type { CardFormat, ProfileCardInput, ProfileCardSource } from './input'
import { cardFormat, renderCard, type CardPicture, type CardPictures, type CardReport, type CardStyle } from './render'

/** Loads what the card shows of pictures. Each is optional: one that fails is left out and the card is drawn without it. */
export async function loadCardPictures(input: { avatarUrl: string | null; shows: ProfileCardSource['shows'] }, load: typeof loadFlyer = loadFlyer): Promise<CardPictures> {
  const picture = async (url: string | null): Promise<CardPicture | null> => {
    if (!url) return null
    const flyer = await load(url).catch(() => null)
    return flyer && { image: flyer.image, width: flyer.width, height: flyer.height }
  }
  const shows = input.shows.list
  const [avatar, ...posters] = await Promise.all([picture(input.avatarUrl), ...shows.map((show) => picture(show.poster_url))])
  return { avatar, posters: new Map(shows.flatMap((show, index) => (posters[index] ? [[show.id, posters[index]!] as const] : []))) }
}

type Drawing = [style: CardStyle, input: ProfileCardInput, format: CardFormat, pictures: CardPictures, colors: RecapColors]

export async function createCardImage(...drawing: Drawing): Promise<{ blob: Blob; report: CardReport }> {
  const family = await loadFontFamily()
  let report: CardReport = { omitted: [] }
  const blob = await drawToFile(cardFormat(drawing[2]), (ctx) => { report = renderCard({ ctx, family }, ...drawing) })
  return { blob, report }
}

/** A small picture of a design for the chooser, drawn into `target` at its own width. */
export async function drawCardThumbnail(target: HTMLCanvasElement, ...drawing: Drawing): Promise<void> {
  const family = await loadFontFamily()
  await withCanvas(cardFormat(drawing[2]), (ctx, canvas) => {
    renderCard({ ctx, family }, ...drawing)
    target.height = Math.round((target.width * canvas.height) / canvas.width)
    target.getContext('2d')?.drawImage(canvas, 0, 0, target.width, target.height)
  })
}
