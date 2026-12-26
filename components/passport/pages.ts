// Builds the pages of the Passport booklet as DOM nodes. Every name, city and title is set as text or through setAttribute: typed text
// never becomes markup (tests/passport/typed-text.test.mjs).

import { holderInitials, longDate, machineLines, monthYear, type BookPage, type BookStamp, type PassportBook, type PassportHolder } from '@/lib/passport-book'
import { PRINT_TINTS } from '@/lib/passport-print'
import type { Passport } from '@/lib/passport'
import { STAMP_SCALE, stableHash, stampDesign } from '@/lib/passport-stamps'
import { stampArt, stampOutline } from '@/components/passport/stamp-designs'
import { TALLY_DARK_GROUND, TALLY_STROKES, TALLY_STROKE_WIDTH } from '@/lib/brand/tally'
import { FOIL_CENTRE, foilRings, portraitRings, type FixedPrint } from '@/components/passport/print'
import { plannedOutline, random, svg, type StampFonts } from '@/components/passport/stamp-art'
import type { PagePrint } from '@/lib/passport-print'

/** Two arrangements of four places on a page; a stamp keeps its place when others arrive. */
const PLACES = [[[94, 172], [255, 212], [96, 350], [253, 387]], [[96, 212], [254, 172], [97, 387], [254, 350]]] as const

export interface PageContext {
  book: PassportBook
  passport: Passport
  holder: PassportHolder
  fonts: StampFonts
  /** Still to be pressed: the page keeps its place empty. */
  waiting: ReadonlySet<string>
  /** Sets a stamp's picture on an image, now or as soon as it is drawn. */
  picture: (image: HTMLImageElement, stamp: BookStamp) => void
  print: (print: PagePrint | FixedPrint) => string
}

export function make<K extends keyof HTMLElementTagNameMap>(tag: K, className = '', ...children: (Node | string)[]): HTMLElementTagNameMap[K] {
  const element = document.createElement(tag)
  if (className) element.className = className
  element.append(...children)
  return element
}
const hidden = <T extends Element>(element: T): T => { element.setAttribute('aria-hidden', 'true'); return element }

/** Roughly how wide a name is: Chinese, Japanese and Korean characters count twice. */
const breadth = (text: string) => Array.from(text).reduce((sum, letter) => sum + (/[\u1100-\u11ff\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af\uff00-\uff60]/.test(letter) ? 2 : 1), 0)
const sized = (text: string, long: number, longer: number) => (breadth(text) > longer ? ' pb-longer' : breadth(text) > long ? ' pb-long' : '')

function head(title: string, subtitle: string, code: string, small = false) {
  const mark = hidden(make('span', small ? 'pb-code pb-code-small' : 'pb-code', code))
  return make('div', `pb-u pb-head${sized(title, 15, 24)}`, make('h2', '', title), make('p', '', subtitle), mark)
}
const microprint = () => hidden(make('div', 'pb-u pb-micro', 'CONCERTPASSPORT'.repeat(24)))
const foot = (holder: PassportHolder, page: number) => make('div', 'pb-u pb-foot',
  hidden(make('span', '', `CP ${holder.number.slice(0, 4)} ${holder.number.slice(4)}`)), make('b', '', make('span', 'sr-only', 'Page '), String(page)))

export function portrait(holder: PassportHolder): Element {
  const initials = () => {
    const name = holderInitials(holder.name)
    const text = svg('text', { x: 56, y: 77.5, 'text-anchor': 'middle', 'font-weight': 800, 'font-size': breadth(name) > 2 ? 24 : 32, 'letter-spacing': -1, fill: '#1f2e54' }, name)
    return svg('svg', { class: 'pb-portrait', viewBox: '0 0 112 140', role: 'img', 'aria-label': holder.name },
      svg('rect', { width: 112, height: 140, class: 'pb-portrait-paper' }),
      svg('path', { d: portraitRings(), fill: 'none', stroke: '#2c3f6b', 'stroke-width': 0.5, opacity: 0.75 }),
      svg('circle', { cx: 56, cy: 66, r: 31, class: 'pb-portrait-paper', stroke: '#2c3f6b', 'stroke-width': 0.8 }), text)
  }
  if (!holder.photo) return initials()
  const image = make('img', 'pb-portrait')
  image.alt = holder.name
  image.referrerPolicy = 'no-referrer'
  image.draggable = false
  image.addEventListener('error', () => image.replaceWith(initials()), { once: true })
  image.src = holder.photo
  return image
}

function holderPage(page: HTMLElement, { book, passport, holder }: PageContext) {
  const first = book.visited[0]?.shows[0].printed ?? null, newest = book.newest?.shows[0].printed ?? null
  const entry = (label: string, value: string, className = '') => make('div', className, make('dt', '', label), make('dd', '', value))
  const { venues, cities, regions, countries } = passport.totals
  const signature = hidden(make('span', 'pb-signature', holder.name))
  signature.style.setProperty('--size', String(Math.max(17, Math.min(40, 40 * 15 / Math.max(15, breadth(holder.name))))))
  page.append(
    head('Passport', 'Show Tracker', `No. ${holder.number.slice(0, 4)} ${holder.number.slice(4)}`, true), microprint(),
    make('div', 'pb-u pb-id', portrait(holder), make('dl', '', entry('Name', holder.name, `pb-name${sized(holder.name, 14, 19)}`),
      ...(holder.since ? [entry('Member since', monthYear(holder.since))] : []),
      entry('First stamp', first ? longDate(first) : 'None yet'), entry('Newest stamp', newest ? longDate(newest) : 'None yet'))),
    make('dl', 'pb-u pb-totals', ...([['Venues', venues], ['Cities', cities], ['Regions', regions], ['Countries', countries]] as const).map(([label, value]) => entry(label, String(value)))),
    make('div', 'pb-u pb-sign', signature, make('span', 'pb-sign-line', 'Signature of holder')),
    hidden(make('div', 'pb-machine', machineLines(holder, passport, first, newest).join('\n'))),
  )
  page.style.setProperty('--pb-tint', '#2c3f6b')
}

export function stampLabel(stamp: BookStamp): string {
  const day = longDate(stamp.shows[0].printed)
  return stamp.planned ? `${stamp.name}. Not visited yet. Show on ${day}.` : `${stamp.name}. First visit ${day}.`
}

function stampButton(stamp: BookStamp, index: number, place: readonly [number, number], context: PageContext) {
  const { spec } = stamp
  const [left, top, right, bottom] = stampDesign(spec.design)!.box, width = right - left, height = bottom - top
  // The button is the box around the stamp's design, so its focus ring and its touch area are the stamp; the art fills a square around it.
  const button = make('button', 'pb-stamp')
  button.type = 'button'
  button.dataset.stamp = String(index)
  button.setAttribute('aria-label', stampLabel(stamp))
  const set = (name: string, value: number) => button.style.setProperty(name, String(Math.round(value * 100) / 100))
  set('--x', place[0] + spec.dx); set('--y', place[1] + spec.dy); set('--l', left); set('--t', top); set('--w', width); set('--h', height)
  button.style.setProperty('--turn', `${spec.rotation.toFixed(2)}deg`)
  const art = hidden(make('span', 'pb-art'))
  if (stamp.planned) art.append(plannedOutline(stamp, context.fonts))
  else {
    const image = (className: string) => { const picture = make('img', className); picture.alt = ''; picture.draggable = false; context.picture(picture, stamp); return picture }
    if (context.waiting.has(stamp.key)) { button.classList.add('pb-waiting'); button.tabIndex = -1; art.append(image('pb-bloom')) }
    art.append(image('pb-ink'))
  }
  button.append(art)
  return button
}

export function buildPage(page: BookPage, number: number, verso: boolean, context: PageContext): HTMLElement {
  const element = make('div', `pb-page pb-${page.kind}${verso ? ' pb-verso' : ''}`)
  element.style.setProperty('--pb-print', context.print(page.kind === 'city' ? page.print : page.kind))
  if (page.kind === 'endpaper') {
    element.append(make('div', 'pb-panel', make('p', '', 'Select a stamp to see every show at that venue.'), make('p', '', 'A dotted outline is a show you are going to at a new venue.')))
  } else if (page.kind === 'holder') holderPage(element, context)
  else if (page.kind === 'blank') element.append(make('p', 'pb-u pb-unused', page.title, make('span', '', page.note)), foot(context.holder, number))
  else {
    element.style.setProperty('--pb-tint', PRINT_TINTS[page.print.tint].heading)
    element.append(head(page.title, page.subtitle, page.code), microprint(), foot(context.holder, number))
    page.stamps.forEach((stamp, i) => element.append(stampButton(stamp, context.book.stamps.indexOf(stamp), PLACES[page.places][i], context)))
  }
  return element
}

/** The inside of the back cover, facing the last page when the page count is odd. */
export function backEndpaper(context: PageContext): HTMLElement {
  const element = make('div', 'pb-page pb-endpaper')
  element.style.setProperty('--pb-print', context.print('endpaper'))
  return element
}

/** The same cover as PassportCover.tsx, which the server sends. */
export function buildCover(holder: PassportHolder): HTMLButtonElement {
  const rings = foilRings()
  const mark = (className: string, dy: number) => svg('g', { class: className, transform: `translate(0 ${dy})` },
    svg('path', { 'stroke-width': 0.7, d: rings }), svg('circle', { r: FOIL_CENTRE.outer, 'stroke-width': 1.5 }), svg('circle', { r: FOIL_CENTRE.inner, 'stroke-width': 1.5 }))
  // The application's own mark in its own colours, inside the foil ring. The cover is dark in every appearance.
  const tally = svg('g', { transform: 'translate(-33.6 -34.5) scale(.69)' }, ...TALLY_STROKES.map(({ id, from, to }) => (
    svg('line', { x1: from[0], y1: from[1], x2: to[0], y2: to[1], stroke: TALLY_DARK_GROUND[id], 'stroke-width': TALLY_STROKE_WIDTH, 'stroke-linecap': 'round' }))))
  const cover = make('button', 'pb-cover', make('span', 'pb-foil pb-issuer', 'Show Tracker'),
    svg('svg', { viewBox: '-88 -88 176 176', 'aria-hidden': 'true' }, mark('pb-low', -0.7), mark('pb-high', 0.8), mark('', 0), tally),
    make('span', 'pb-foil pb-title', 'Concert', make('br'), 'Passport'), make('span', 'pb-foil pb-who', holder.name))
  cover.type = 'button'
  cover.setAttribute('aria-label', `Concert Passport, ${holder.name}. Open`)
  return cover
}

let blocks = 0
/** A wood-mounted rubber stamp seen from above: its own design is printed on the top of the block, as on real ones. */
export function stampBlock(stamp: BookStamp, picture: PageContext['picture']): HTMLElement {
  const viewBox = '-96 -96 192 192', id = `pb-wood-${++blocks}`, art = stampArt(stamp.spec.design)
  const [x0, y0, x1, y1] = stampDesign(stamp.spec.design)!.box, x = (x0 + x1) / 2, y = (y0 + y1) / 2
  // The block is the stamp's form, 8 units larger all round.
  const larger = `translate(${x} ${y}) scale(${((x1 - x0 + 16) / (x1 - x0)).toFixed(3)} ${((y1 - y0 + 16) / (y1 - y0)).toFixed(3)}) translate(${-x} ${-y}) scale(${STAMP_SCALE})`
  const form = (attributes: Record<string, string | number> = {}) => svg('path', { d: art ? stampOutline(art) : '', transform: larger, ...attributes })
  const r = random(stableHash(stamp.key, 9))
  let grain = ''
  for (let i = 0; i < 34; i++) {
    const row = -104 + i * 6.2 + r() * 3, k = r() * 6
    for (let s = 0; s <= 26; s++) { const t = s / 26; grain += `${s ? 'L' : 'M'}${(-108 + t * 216).toFixed(1)} ${(row + 2.6 * Math.sin(t * 5 + k) + 1.4 * Math.sin(t * 13 + i)).toFixed(1)}` }
  }
  const image = make('img')
  image.alt = ''
  picture(image, stamp)
  return hidden(make('div', 'pb-tool',
    svg('svg', { class: 'pb-tool-shadow', viewBox }, form({ fill: '#1a1206' })),
    svg('svg', { viewBox }, svg('clipPath', { id }, form()), svg('g', { transform: 'translate(0 6)' }, form({ fill: '#4e3019' })),
      svg('g', { transform: 'translate(0 3)' }, form({ fill: '#65421f' })), form({ fill: '#b88d5c' }),
      svg('g', { 'clip-path': `url(#${id})`, fill: 'none' }, svg('path', { d: grain, stroke: '#93693a', 'stroke-width': 1.1, opacity: 0.6 }), form({ stroke: '#d3ab79', 'stroke-width': 3 }))),
    image))
}
