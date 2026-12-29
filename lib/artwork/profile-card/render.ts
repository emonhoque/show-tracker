// The profile card's three designs (FT-0213), drawn by the artwork engine every picture uses: Satoshi measured and fitted by lib/artwork/text.ts,
// the Tally mark as the one branding (DEC-913), the engine's own formats and the Recap palettes of the member's theme, so the card is never a second
// color system. Same input and pictures give the same drawing.
import { ARTWORK_FORMATS, type ArtworkFormat } from '../formats'
import { bottomOf, brand, fit, number, PAD, plural, rect, upper } from '../recap/kit'
import type { LineupColors, NumbersColors, RecapColors } from '../recap/colors'
import type { Palette } from '../palette'
import { drawBlock, drawFlow, fitFlow, setType, write, type Flow, type Pen } from '../text'
import { passportLine, type CardBlock, type CardFormat, type ProfileCardInput } from './input'

export const CARD_STYLES = [
  { id: 'pass', label: 'Concert Pass', line: 'Your figures and favorites on a clean pass' },
  { id: 'bill', label: 'Headliner', line: 'You top the bill, with the artists you see most' },
  { id: 'wall', label: 'Poster Row', line: 'Your favorite shows, poster by poster' },
] as const
export type CardStyle = (typeof CARD_STYLES)[number]['id']

/** A picture the card may hold, already loaded (the avatar, a show's poster). Null where it could not be: the card draws without it. */
export interface CardPicture { image: CanvasImageSource; width: number; height: number }
export interface CardPictures { avatar: CardPicture | null; posters: ReadonlyMap<string, CardPicture> }
export const NO_PICTURES: CardPictures = { avatar: null, posters: new Map() }

/** What a drawing left out for want of room, so the page can say so. */
export interface CardReport { omitted: CardBlock[] }

/** A picture drawn to fill a box, cut evenly on its long side (cover). */
function cover({ ctx }: Pen, picture: CardPicture, x: number, y: number, w: number, h: number) {
  const scale = Math.max(w / picture.width, h / picture.height)
  const sw = w / scale, sh = h / scale
  ctx.drawImage(picture.image, (picture.width - sw) / 2, (picture.height - sh) / 2, sw, sh, x, y, w, h)
}

/** The photo in a circle, or the member's initials on the accent when there is none. */
function avatar(pen: Pen, input: ProfileCardInput, picture: CardPicture | null, cx: number, cy: number, r: number, fill: string, ink: string) {
  const { ctx } = pen
  ctx.save()
  ctx.beginPath()
  ctx.arc(cx, cy, r, 0, Math.PI * 2)
  ctx.fillStyle = fill
  ctx.fill()
  if (picture) {
    ctx.clip()
    cover(pen, picture, cx - r, cy - r, r * 2, r * 2)
  } else {
    setType(pen, 800, Math.round(r * 0.78))
    ctx.textBaseline = 'middle'
    ctx.fillStyle = ink
    ctx.textAlign = 'center'
    ctx.fillText(input.initials, cx, cy + r * 0.04)
    ctx.textBaseline = 'alphabetic'
  }
  ctx.restore()
}

const showsHead = (shows: NonNullable<ProfileCardInput['shows']>) => (shows.favorites ? plural(shows.list.length, 'Favorite show') : plural(shows.list.length, 'Recent show'))

interface Section { id: CardBlock; head: string; items: string[] }

/** The sections a design lists, each a heading and its items, in this order. Empty sections are not there. */
function sections(input: ProfileCardInput): Section[] {
  const { shows, artists, badges, passport, goals, bucketList } = input
  const all: Section[] = [
    { id: 'shows', head: shows ? showsHead(shows) : '', items: shows?.list.map((show) => show.title) ?? [] },
    { id: 'artists', head: 'Seen most', items: artists.slice(0, 5).map((artist) => `${artist.name} ×${artist.times}`) },
    { id: 'badges', head: badges ? `${number(badges.total)} ${plural(badges.total, 'badge')}` : '', items: badges?.names ?? [] },
    { id: 'passport', head: 'Passport', items: passport ? [passportLine(passport), passport.places.join(', ')].filter(Boolean) : [] },
    { id: 'goals', head: plural(goals.length, 'Goal'), items: goals.map((goal) => `${goal.label} ${number(goal.current)}/${number(goal.target)}`) },
    { id: 'bucketList', head: 'Still to see', items: bucketList },
  ]
  return all.filter(({ items }) => items.length > 0)
}

/** Items in up to two rows at their largest size; a name is never broken over two rows while it fits one. */
const rowsOf = (pen: Pen, names: string[], { width, weight, max, min, lead }: { width: number; weight: number; max: number; min: number; lead?: string }): Flow =>
  fitFlow(pen, names, { width, weight, max, min, lead, leading: LEADING, maxHeight: max * LEADING * 2 })
const LEADING = 1.24

const figureTriple = (input: ProfileCardInput) => input.figures
  ? [[input.figures.shows, plural(input.figures.shows, 'show')], [input.figures.artists, plural(input.figures.artists, 'artist')], [input.figures.venues, plural(input.figures.venues, 'venue')]] as const
  : null

/** Concert Pass: the accent band with photo and name, three large figures, then the chosen sections as long as they fit. */
function drawPass(pen: Pen, input: ProfileCardInput, format: ArtworkFormat, pictures: CardPictures, colors: NumbersColors): CardReport {
  const { ctx } = pen
  const { width, height } = format
  const inner = width - PAD * 2
  const bottom = bottomOf(format) - 40
  rect(pen, 0, 0, width, height, colors.paper)
  let y = format.safeTop
  const identity = input.name || input.handle || input.avatarUrl !== null
  if (identity) {
    const bandHeight = format.id === 'square' ? 250 : 300
    rect(pen, 0, 0, width, y + bandHeight, colors.accent)
    const r = format.id === 'square' ? 78 : 92
    avatar(pen, input, pictures.avatar, PAD + r, y + bandHeight / 2, r, colors.onBand, colors.accent)
    const left = PAD + r * 2 + 36
    const name = fit(pen, input.name ?? '', { width: width - left - PAD, weight: 900, max: 84, min: 44, lines: 2, leading: 1.02 })
    const handle = input.handle ? fit(pen, input.handle, { width: width - left - PAD, weight: 600, max: 34, min: 24 }) : null
    const block = name.height + (handle ? handle.height + 10 : 0)
    let top = y + (bandHeight - block) / 2
    top = drawBlock(pen, name, left, top, colors.paper)
    if (handle) drawBlock(pen, handle, left, top + 10, colors.onBand)
    y += bandHeight + 56
  } else {
    setType(pen, 900, 30, 0.14)
    write(pen, 'MY CONCERT LIFE', PAD, y + 30, colors.accent)
    y += 80
  }
  const figures = figureTriple(input)
  if (figures) {
    const column = inner / 3
    const labels = figures.map(([value, label], index) => {
      const x = PAD + column * index
      const big = fit(pen, number(value), { width: column - 16, weight: 900, max: 112, min: 48 })
      drawBlock(pen, big, x, y, colors.ink)
      setType(pen, 700, 26, 0.08)
      write(pen, upper(label), x, y + big.height + 34, colors.muted)
      return y + big.height + 34
    })
    y = Math.max(...labels) + 46
    if (input.figures?.since) {
      setType(pen, 600, 26)
      write(pen, `Since ${input.figures.since}${input.figures.sets > 0 ? ` · ${number(input.figures.sets)} ${plural(input.figures.sets, 'set')}` : ''}`, PAD, y, colors.muted)
      y += 50
    } else y += 10
  }
  const omitted: CardBlock[] = []
  for (const section of sections(input)) {
    const head = fit(pen, upper(section.head), { width: inner, weight: 800, max: 24, min: 22, tracking: 0.12 })
    const rows = rowsOf(pen, section.items, { width: inner, weight: 600, max: 36, min: 26 })
    if (y + head.height + 6 + rows.height > bottom) { omitted.push(section.id); continue }
    y = drawBlock(pen, head, PAD, y, colors.accent) + 6
    y = drawFlow(pen, rows, PAD, y, { text: colors.ink, dot: colors.accent }) + 30
  }
  brand(pen, width - PAD, bottomOf(format), colors.muted)
  return { omitted }
}

/** Headliner: the member at the top of a festival bill, the artists they see most billed beneath in falling sizes, the figures as the footer. */
function drawBill(pen: Pen, input: ProfileCardInput, format: ArtworkFormat, pictures: CardPictures, colors: LineupColors): CardReport {
  const { ctx } = pen
  const { width, height } = format
  const inner = width - PAD * 2
  rect(pen, 0, 0, width, height, colors.ground)
  let y = format.safeTop + 10
  if (input.avatarUrl !== null) {
    const r = format.id === 'square' ? 56 : 68
    avatar(pen, input, pictures.avatar, width / 2, y + r, r, colors.alt, colors.on)
    y += r * 2 + 30
  }
  setType(pen, 800, 26, 0.24)
  write(pen, 'TONIGHT’S HEADLINER', width / 2, y + 26, colors.alt, 'center')
  y += 50
  const name = fit(pen, upper(input.name ?? 'My concert life'), { width: inner, weight: 900, max: format.id === 'square' ? 112 : 132, min: 52, lines: 2, leading: 0.98 })
  y = drawBlock(pen, name, width / 2, y, colors.hi, 'center')
  if (input.handle) {
    setType(pen, 600, 30)
    write(pen, input.handle, width / 2, y + 42, colors.alt, 'center')
    y += 56
  }
  y += 40
  const footer = bottomOf(format) - 150
  const omitted: CardBlock[] = []
  // The artists in tiers: two, then three, then the rest, each tier smaller.
  const tiers = [input.artists.slice(0, 2), input.artists.slice(2, 5), input.artists.slice(5, 8)].filter((tier) => tier.length)
  tiers.forEach((tier, index) => {
    const rows = rowsOf(pen, tier.map((artist) => upper(artist.name)), { width: inner, weight: index === 0 ? 900 : 800, max: [76, 54, 40][index], min: [38, 30, 26][index] })
    if (y + rows.height > footer) { if (!omitted.includes('artists')) omitted.push('artists'); return }
    y = drawFlow(pen, rows, width / 2, y, { text: index === 0 ? colors.lo : colors.alt, dot: colors.hi }, 'center') + 14
  })
  for (const section of sections(input).filter((entry) => entry.id !== 'artists')) {
    const rows = rowsOf(pen, section.items, { width: inner, weight: 700, max: 30, min: 24, lead: upper(section.head) })
    if (y + rows.height > footer) { omitted.push(section.id); continue }
    y = drawFlow(pen, rows, width / 2, y, { text: colors.alt, dot: colors.hi, lead: colors.hi }, 'center') + 14
  }
  const figures = figureTriple(input)
  if (figures) {
    rect(pen, PAD, footer + 30, inner, 4, colors.hi)
    const line = fit(pen, figures.map(([value, label]) => `${number(value)} ${upper(label)}`).join('   ·   '), { width: inner, weight: 900, max: 44, min: 26 })
    drawBlock(pen, line, width / 2, footer + 60, colors.lo, 'center')
  }
  brand(pen, width / 2, bottomOf(format), colors.alt, 'center')
  return { omitted }
}

/** Poster Row: the chosen shows' posters across the top (a show without one is a panel with its title), the member and the rest below. */
function drawWall(pen: Pen, input: ProfileCardInput, format: ArtworkFormat, pictures: CardPictures, colors: Palette): CardReport {
  const { ctx } = pen
  const { width, height } = format
  const inner = width - PAD * 2
  rect(pen, 0, 0, width, height, colors.ground)
  const shows = input.shows?.list ?? []
  let y = format.safeTop
  if (shows.length) {
    const gap = 18
    const most = format.id === 'square' ? 420 : 560
    // One or two posters keep a poster's shape and stand in the middle.
    const w = Math.min((inner - gap * (shows.length - 1)) / shows.length, most * 3 / 4)
    const h = Math.min(w * 4 / 3, most)
    const left = (width - w * shows.length - gap * (shows.length - 1)) / 2
    shows.forEach((show, index) => {
      const x = left + index * (w + gap)
      const poster = pictures.posters.get(show.id)
      if (poster) cover(pen, poster, x, y, w, h)
      else {
        rect(pen, x, y, w, h, colors.accent)
        const title = fit(pen, upper(show.title), { width: w - 32, weight: 900, max: 44, min: 22, lines: 5, leading: 1.02 })
        drawBlock(pen, title, x + 16, y + 20, colors.onAccent)
      }
    })
    setType(pen, 800, 24, 0.12)
    write(pen, upper(showsHead(input.shows!)), shows.length < 3 ? width / 2 : PAD, y + h + 44, colors.accent, shows.length < 3 ? 'center' : 'left')
    y += h + 80
  }
  const bottom = bottomOf(format) - 40
  const omitted: CardBlock[] = []
  if (input.name || input.handle || input.avatarUrl !== null) {
    const r = 54
    let left = PAD
    if (input.avatarUrl !== null) { avatar(pen, input, pictures.avatar, PAD + r, y + r, r, colors.accent, colors.onAccent); left += r * 2 + 28 }
    const name = fit(pen, input.name ?? '', { width: width - left - PAD, weight: 900, max: 72, min: 40, lines: 1 })
    drawBlock(pen, name, left, y + (input.handle ? 6 : 24), colors.accent)
    if (input.handle) { setType(pen, 600, 28); write(pen, input.handle, left, y + name.height + 40, colors.accent) }
    y += r * 2 + 40
  }
  const figures = figureTriple(input)
  if (figures) {
    const line = fit(pen, figures.map(([value, label]) => `${number(value)} ${label}`).join('  ·  '), { width: inner, weight: 800, max: 46, min: 28 })
    y = drawBlock(pen, line, PAD, y, colors.accent) + 30
  }
  for (const section of sections(input).filter((entry) => entry.id !== 'shows')) {
    const rows = rowsOf(pen, section.items, { width: inner, weight: 600, max: 32, min: 24, lead: `${section.head}:` })
    if (y + rows.height > bottom) { omitted.push(section.id); continue }
    y = drawFlow(pen, rows, PAD, y, { text: colors.accent, dot: colors.accent }) + 18
  }
  brand(pen, width - PAD, bottomOf(format), colors.accent)
  return { omitted }
}

export const cardFormat = (id: CardFormat) => ARTWORK_FORMATS.find((format) => format.id === id)!

export function renderCard(pen: Pen, style: CardStyle, input: ProfileCardInput, formatId: CardFormat, pictures: CardPictures, colors: RecapColors): CardReport {
  const format = cardFormat(formatId)
  pen.ctx.save()
  try {
    if (style === 'bill') return drawBill(pen, input, format, pictures, colors.lineup)
    if (style === 'wall') return drawWall(pen, input, format, pictures, colors.wall)
    return drawPass(pen, input, format, pictures, colors.numbers)
  } finally {
    pen.ctx.restore()
  }
}
