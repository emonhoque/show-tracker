// The profile card's three designs (FT-0213), drawn by the artwork engine every picture uses: Satoshi measured and fitted by lib/artwork/text.ts,
// the Tally mark as the one branding (DEC-913), the engine's own formats and the Recap palettes of the member's theme, so the card is never a second
// color system. Same input and pictures give the same drawing.
//
// A card holds everything the member turned on. Each design is laid out at a `Fit`: how far its type, spacing and pictures are between their
// comfortable and their smallest size. The roomiest one at which the whole card fits is the one painted (`renderCard`).
import { ARTWORK_FORMATS, type ArtworkFormat } from '../formats'
import { bottomOf, brand, fit, number, PAD, plural, rect, upper } from '../recap/kit'
import type { LineupColors, NumbersColors, RecapColors } from '../recap/colors'
import type { Palette } from '../palette'
import { drawBlock, drawFlow, fitBlock, fitFlow, setType, write, type Flow, type Pen } from '../text'
import { passportLine, type CardBlock, type ProfileCardInput } from './input'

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

/** The one format of the card: 1080 by 1350. */
export const CARD: ArtworkFormat = ARTWORK_FORMATS.find((format) => format.id === 'portrait')!
/** Kept free above the bottom edge for the Tally mark. */
const BRAND_ROOM = 40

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

/** How a card is laid out: `ease` 1 is the comfortable size of everything, 0 the smallest; `rows` is how many rows one section may take. */
interface Fit { ease: number; rows: number }
/** Roomiest first. Only when the smallest sizes are not enough are long lists shortened, to a visible "+2 more"; a section is never left out. */
const FITS: Fit[] = [
  ...Array.from({ length: 21 }, (_, step) => ({ ease: 1 - step / 20, rows: Infinity })),
  ...[3, 2, 1].map((rows) => ({ ease: 0, rows })),
]
/** A size between its comfortable and its smallest value, in whole pixels. */
const sized = ({ ease }: Fit, most: number, least: number) => Math.round(least + (most - least) * ease)

/** The smallest type of a list's names and of everything else: still readable on a phone, where the card is a third of its size. */
const SMALLEST_NAME = 24
const SMALLEST = 22
const LEADING = 1.24

/**
 * Names in rows, all at one size: `size`, or smaller when that is what keeps a name whole on one row. A name wider than a row at the
 * smallest size continues on the next, or, where the rows are limited, ends in "…"; names there is no row for are counted ("+2 more").
 */
function rowsOf(pen: Pen, names: string[], { width, weight, size, min = SMALLEST_NAME, rows, within = rows, lead }: { width: number; weight: number; size: number; min?: number; rows: number; /** Smaller rather than more rows than this. */ within?: number; lead?: string }): Flow {
  const at = (list: string[], px: number, height = Infinity) => fitFlow(pen, list, { width, weight, max: px, min: px, lead, leading: LEADING, maxHeight: height })
  for (let px = size; px > min; px -= 2) {
    setType(pen, weight, px)
    const whole = names.every((name) => pen.ctx.measureText(name).width <= width)
    if (!whole) continue
    const flow = at(names, px)
    if (flow.rows.length <= Math.min(rows, within)) return flow
  }
  if (rows === Infinity) return at(names, min)
  setType(pen, weight, min)
  // The heading stands before the first name, and a row that has more to say ends in a count.
  const room = width - (lead ? pen.ctx.measureText(`${lead} `).width : 0) - (names.length > 1 ? pen.ctx.measureText('   +9 more').width : 0)
  const cut = names.map((name) => fitBlock(pen, name, { width: rows === 1 ? room : width, weight, max: min, min, maxLines: 1 }).lines[0] ?? '')
  return at(cut, min, rows * min * LEADING + 1)
}

const figureTriple = (input: ProfileCardInput) => input.figures
  ? [[input.figures.shows, plural(input.figures.shows, 'show')], [input.figures.artists, plural(input.figures.artists, 'artist')], [input.figures.venues, plural(input.figures.venues, 'venue')]] as const
  : null

/** One design at one fit. It answers how far the card runs past its room: nothing, or less, when everything is on it. */
type Design<Colors> = (pen: Pen, input: ProfileCardInput, pictures: CardPictures, colors: Colors, fitted: Fit) => number

/** Concert Pass: the accent band with photo and name, three large figures, then the chosen sections. */
const drawPass: Design<NumbersColors> = (pen, input, pictures, colors, fitted) => {
  const { width, height, safeTop } = CARD
  const inner = width - PAD * 2
  rect(pen, 0, 0, width, height, colors.paper)
  let y: number = safeTop
  if (input.name || input.handle || input.avatarUrl !== null) {
    const band = sized(fitted, 300, 172)
    rect(pen, 0, 0, width, y + band, colors.accent)
    const r = sized(fitted, 92, 62)
    avatar(pen, input, pictures.avatar, PAD + r, y + band / 2, r, colors.onBand, colors.accent)
    const left = PAD + r * 2 + 36
    const name = fit(pen, input.name ?? '', { width: width - left - PAD, weight: 900, max: sized(fitted, 84, 56), min: 40, lines: 2, leading: 1.02 })
    const handle = input.handle ? fit(pen, input.handle, { width: width - left - PAD, weight: 600, max: sized(fitted, 34, 28), min: SMALLEST }) : null
    const block = name.height + (handle ? handle.height + 10 : 0)
    const top = drawBlock(pen, name, left, y + (band - block) / 2, colors.paper)
    if (handle) drawBlock(pen, handle, left, top + 10, colors.onBand)
    y += band + sized(fitted, 56, 26)
  } else {
    setType(pen, 900, 30, 0.14)
    write(pen, 'MY CONCERT LIFE', PAD, y + 30, colors.accent)
    y += sized(fitted, 80, 56)
  }
  const figures = figureTriple(input)
  if (figures) {
    const column = inner / 3
    const label = sized(fitted, 26, SMALLEST)
    const blocks = figures.map(([value]) => fit(pen, number(value), { width: column - 16, weight: 900, max: sized(fitted, 112, 60), min: 48 }))
    const under = y + Math.max(...blocks.map((block) => block.height)) + label + 8
    figures.forEach(([, word], index) => {
      drawBlock(pen, blocks[index], PAD + column * index, y, colors.ink)
      setType(pen, 700, label, 0.08)
      write(pen, upper(word), PAD + column * index, under, colors.muted)
    })
    y = under
    if (input.figures?.since) {
      setType(pen, 600, label)
      write(pen, `Since ${input.figures.since}${input.figures.sets > 0 ? ` · ${number(input.figures.sets)} ${plural(input.figures.sets, 'set')}` : ''}`, PAD, y + label + sized(fitted, 20, 10), colors.muted)
      y += label + sized(fitted, 20, 10)
    }
    y += sized(fitted, 50, 22)
  }
  const gap = sized(fitted, 30, 12)
  for (const section of sections(input)) {
    const head = fit(pen, upper(section.head), { width: inner, weight: 800, max: sized(fitted, 24, SMALLEST), min: SMALLEST, tracking: 0.12 })
    y = drawBlock(pen, head, PAD, y, colors.accent) + sized(fitted, 6, 0)
    y = drawFlow(pen, rowsOf(pen, section.items, { width: inner, weight: 600, size: sized(fitted, 36, SMALLEST_NAME), rows: fitted.rows }), PAD, y, { text: colors.ink, dot: colors.accent }) + gap
  }
  brand(pen, width - PAD, bottomOf(CARD), colors.muted)
  return y - gap - (bottomOf(CARD) - BRAND_ROOM)
}

/** Headliner: the member at the top of a festival bill, the artists they see most billed beneath in falling sizes, the figures as the footer. */
const drawBill: Design<LineupColors> = (pen, input, pictures, colors, fitted) => {
  const { width, height, safeTop } = CARD
  const inner = width - PAD * 2
  rect(pen, 0, 0, width, height, colors.ground)
  let y: number = safeTop + sized(fitted, 10, 0)
  if (input.avatarUrl !== null) {
    const r = sized(fitted, 68, 44)
    avatar(pen, input, pictures.avatar, width / 2, y + r, r, colors.alt, colors.on)
    y += r * 2 + sized(fitted, 30, 14)
  }
  const top = sized(fitted, 26, SMALLEST)
  setType(pen, 800, top, 0.24)
  write(pen, 'TONIGHT’S HEADLINER', width / 2, y + top, colors.alt, 'center')
  y += top + sized(fitted, 24, 10)
  const name = fit(pen, upper(input.name ?? 'My concert life'), { width: inner, weight: 900, max: sized(fitted, 132, 76), min: 48, lines: 2, leading: 0.98 })
  y = drawBlock(pen, name, width / 2, y, colors.hi, 'center')
  if (input.handle) {
    const size = sized(fitted, 30, 24)
    setType(pen, 600, size)
    write(pen, input.handle, width / 2, y + size + sized(fitted, 12, 4), colors.alt, 'center')
    y += size + sized(fitted, 26, 12)
  }
  y += sized(fitted, 40, 14)
  const figures = figureTriple(input)
  const footer = figures ? bottomOf(CARD) - sized(fitted, 150, 122) : bottomOf(CARD) - BRAND_ROOM
  const gap = sized(fitted, 14, 8)
  // The artists in tiers: two, then three, then the rest, each tier smaller.
  const tiers = [input.artists.slice(0, 2), input.artists.slice(2, 5), input.artists.slice(5, 8)].filter((tier) => tier.length)
  tiers.forEach((tier, index) => {
    const rows = rowsOf(pen, tier.map((artist) => upper(artist.name)), {
      width: inner, weight: index === 0 ? 900 : 800, size: sized(fitted, [76, 54, 40][index], [44, 34, 28][index]), min: [30, 26, SMALLEST_NAME][index], rows: fitted.rows, within: 2,
    })
    y = drawFlow(pen, rows, width / 2, y, { text: index === 0 ? colors.lo : colors.alt, dot: colors.hi }, 'center') + gap
  })
  for (const section of sections(input).filter((entry) => entry.id !== 'artists')) {
    const rows = rowsOf(pen, section.items, { width: inner, weight: 700, size: sized(fitted, 30, SMALLEST_NAME), rows: fitted.rows, lead: upper(section.head) })
    y = drawFlow(pen, rows, width / 2, y, { text: colors.alt, dot: colors.hi, lead: colors.hi }, 'center') + gap
  }
  if (figures) {
    const line = footer + sized(fitted, 30, 14)
    rect(pen, PAD, line, inner, 4, colors.hi)
    const words = fit(pen, figures.map(([value, label]) => `${number(value)} ${upper(label)}`).join('   ·   '), { width: inner, weight: 900, max: 44, min: 26 })
    drawBlock(pen, words, width / 2, line + sized(fitted, 30, 18), colors.lo, 'center')
  }
  brand(pen, width / 2, bottomOf(CARD), colors.alt, 'center')
  return y - gap - footer
}

/** Poster Row: the chosen shows' posters across the top (a show without one is a panel with its title), the member and the rest below. */
const drawWall: Design<Palette> = (pen, input, pictures, colors, fitted) => {
  const { width, height, safeTop } = CARD
  const inner = width - PAD * 2
  rect(pen, 0, 0, width, height, colors.ground)
  const shows = input.shows?.list ?? []
  let y: number = safeTop
  if (shows.length) {
    const gap = 18
    // Posters keep their shape: one or two, or smaller ones beside much text, stand in the middle.
    const h = Math.min((inner - gap * (shows.length - 1)) / shows.length * 4 / 3, sized(fitted, 560, 236))
    const w = h * 3 / 4
    const row = w * shows.length + gap * (shows.length - 1)
    const left = (width - row) / 2
    shows.forEach((show, index) => {
      const x = left + index * (w + gap)
      const poster = pictures.posters.get(show.id)
      if (poster) { cover(pen, poster, x, y, w, h); return }
      rect(pen, x, y, w, h, colors.accent)
      const lines = Math.floor((h - 36) / (SMALLEST * 1.12))
      const title = fitBlock(pen, upper(show.title), { width: w - 32, weight: 900, max: 44, min: SMALLEST, maxLines: Math.min(6, lines), maxHeight: h - 36, leading: 1.02 })
      drawBlock(pen, title, x + 16, y + 18, colors.onAccent)
    })
    const middle = row < inner - 1
    setType(pen, 800, 24, 0.12)
    write(pen, upper(showsHead(input.shows!)), middle ? width / 2 : PAD, y + h + sized(fitted, 44, 34), colors.accent, middle ? 'center' : 'left')
    y += h + sized(fitted, 80, 54)
  }
  if (input.name || input.handle || input.avatarUrl !== null) {
    const r = sized(fitted, 54, 42)
    const left = PAD + (input.avatarUrl !== null ? r * 2 + 28 : 0)
    if (input.avatarUrl !== null) avatar(pen, input, pictures.avatar, PAD + r, y + r, r, colors.accent, colors.onAccent)
    const name = fit(pen, input.name ?? '', { width: width - left - PAD, weight: 900, max: sized(fitted, 72, 50), min: 36, lines: 2, leading: 1.02 })
    const handle = input.handle ? fit(pen, input.handle, { width: width - left - PAD, weight: 600, max: 28, min: SMALLEST }) : null
    const under = drawBlock(pen, name, left, y + Math.max(0, r * 2 - name.height - (handle ? handle.height + 4 : 0)) / 2, colors.accent)
    const end = handle ? drawBlock(pen, handle, left, under + 4, colors.accent) : under
    y = Math.max(y + r * 2, end) + sized(fitted, 40, 16)
  } else if (!shows.length) {
    setType(pen, 900, 30, 0.14)
    write(pen, 'MY CONCERT LIFE', PAD, y + 30, colors.accent)
    y += sized(fitted, 80, 56)
  }
  const figures = figureTriple(input)
  if (figures) {
    const line = fit(pen, figures.map(([value, label]) => `${number(value)} ${label}`).join('  ·  '), { width: inner, weight: 800, max: sized(fitted, 46, 34), min: 28 })
    y = drawBlock(pen, line, PAD, y, colors.accent) + sized(fitted, 30, 12)
  }
  const gap = sized(fitted, 18, 8)
  for (const section of sections(input).filter((entry) => entry.id !== 'shows')) {
    const rows = rowsOf(pen, section.items, { width: inner, weight: 600, size: sized(fitted, 32, SMALLEST_NAME), rows: fitted.rows, lead: `${section.head}:` })
    y = drawFlow(pen, rows, PAD, y, { text: colors.accent, dot: colors.accent }) + gap
  }
  brand(pen, width - PAD, bottomOf(CARD), colors.accent)
  return y - gap - (bottomOf(CARD) - BRAND_ROOM)
}

/** The same pen, measuring only: a design can be tried out without a mark on the canvas. */
function trial({ ctx, family }: Pen): Pen {
  const real = new Set<PropertyKey>(['measureText', 'save', 'restore'])
  const nothing = () => {}
  return { family, ctx: new Proxy(ctx, {
    get(target, key) {
      const value = Reflect.get(target, key, target)
      if (typeof value !== 'function') return value
      return real.has(key) ? value.bind(target) : nothing
    },
    set: (target, key, value) => Reflect.set(target, key, value, target),
  }) }
}

export function renderCard(pen: Pen, style: CardStyle, input: ProfileCardInput, pictures: CardPictures, colors: RecapColors): void {
  const draw = (on: Pen, fitted: Fit) => (style === 'bill' ? drawBill(on, input, pictures, colors.lineup, fitted)
    : style === 'wall' ? drawWall(on, input, pictures, colors.wall, fitted) : drawPass(on, input, pictures, colors.numbers, fitted))
  pen.ctx.save()
  try {
    const measuring = trial(pen)
    draw(pen, FITS.find((fitted) => draw(measuring, fitted) <= 0) ?? FITS.at(-1)!)
  } finally {
    pen.ctx.restore()
  }
}
