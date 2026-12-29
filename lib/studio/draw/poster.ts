import { canvasOf, hash, penOf, rnd, type Pen } from '@/lib/journal/draw/canvas'
import { drawRun, faceOf, isPosterFace, widthOf } from '@/lib/journal/draw/type'
import { actsOn, byName, daysOf, type Act, type FestivalDocument, type PosterDesign, type Tier } from '../festival'
import { POSTERS } from './posters'
import { H, W, type Look } from './posters/look'
import { maker, say } from './words'

// The poster of a dream festival: a painted ground, the name, and a bill that finds the largest type that fits. Two ways to read a bill are used by real
// festivals: size by billing, and everybody equal from A to Z. No real festival's name, mark or artwork is copied, and a poster carries no words but the member's own.
// This file sets and draws any poster; what a design looks like is in its own file in posters/.

const looks = new Map<PosterDesign, Look>()
/** Loads a design; it has to be here before a poster in it is measured or drawn. */
export async function loadPoster(design: PosterDesign): Promise<void> {
  if (!looks.has(design)) looks.set(design, (await POSTERS[design].load()).look)
}
export const posterLoaded = (design: PosterDesign) => looks.has(design)
export function lookOf(design: PosterDesign): Look {
  const look = looks.get(design)
  if (!look) throw new Error(`The poster ${design} is not loaded.`)
  return look
}

/** The faces of a loaded design that only posters have. */
export const facesOf = (design: PosterDesign) => { const { head, body, aside, day, faces = [] } = lookOf(design); return [...new Set([head, body, aside.font, ...(day?.font ? [day.font] : []), ...faces])].filter(isPosterFace) }

/** What stands together on a line: a whole set, or a part of one that is too long for a line. `on`: goes on from the line above, so it begins with "b2b". */
interface Piece { names: string[]; on?: boolean; label?: string }
interface Row { y: number; size: number; font: string; line: Piece[]; tone: 1 | 2 | 3; italic?: boolean; /** Set labels stand under the names and not beside them. */ under?: boolean; /** The column of its day, where days stand beside each other. */ left?: number; w?: number; day?: true }
export interface BillPlan { rows: Row[]; columns: { x: number; w: number; day: string; lines: Piece[] }[] | null; size: number; daySize: number; h: number }

const B2B = 'b2b'
/** "b2b" and a label are smaller than the names, so the artists are read first; neither gets too small to read while the names are not. */
const b2bSize = (size: number) => size * 0.62
const asideSize = (size: number, under?: boolean) => (under ? Math.min(size * 0.62, Math.max(size * 0.32, 32)) : Math.min(size * 0.86, Math.max(size * 0.76, 15)))

/** Measures the pieces of a bill in one lettering, at one size. */
function measure(look: Look, font: string, size: number, italic?: boolean, under?: boolean) {
  const joint = widthOf(B2B, look.body, true) * b2bSize(size), space = size * 0.24, small = asideSize(size, under) * (look.aside.larger ?? 1), aside = look.aside
  const name = (text: string) => widthOf(text, font, true, italic) * size
  const names = ({ names: all, on }: Piece) => all.reduce((sum, one) => sum + name(one), 0) + (all.length - 1) * (joint + 2 * space) + (on ? joint + space : 0)
  const label = (text: string) => widthOf(text, aside.font, false, aside.italic) * small
  /** Everything in one piece, or, where that is wider than `room`, whole names on lines of their own and the label with the last of them. */
  const broken = (act: Act, print: (name: string) => string, room: number): Piece[] => {
    const all: Piece[] = [], words = act.label?.trim()
    for (const { name: one } of act.artists) {
      const last = all.at(-1), more = last && { ...last, names: [...last.names, print(one)] }
      if (more && names(more) <= room) all[all.length - 1] = more; else all.push({ names: [print(one)], ...(last && { on: true }) })
    }
    if (words) { const last = all.at(-1)!; if (under || names(last) + space + label(words) <= room) last.label = words; else all.push({ names: [], label: words }) }
    return all
  }
  const whole = (piece: Piece) => (!piece.label ? names(piece) : under ? Math.max(names(piece), label(piece.label)) : piece.names.length ? names(piece) + space + label(piece.label) : label(piece.label))
  return { joint, space, small, names, label, broken, whole }
}

/** Lines of whole sets, about equally long. */
function lines(pieces: readonly Piece[], wide: readonly number[], gap: number, room: number): Piece[][] {
  const fill = (limit: number) => {
    const all: Piece[][] = []
    let used = Infinity
    pieces.forEach((piece, i) => { if (used + gap + wide[i] > limit) { all.push([piece]); used = wide[i] } else { all.at(-1)!.push(piece); used += gap + wide[i] } })
    return all
  }
  const n = fill(room).length
  if (n < 2) return fill(room)
  let low = room / 2, high = room
  for (let i = 0; i < 8; i++) { const middle = (low + high) / 2; if (fill(middle).length > n) low = middle; else high = middle }
  return fill(high)
}

/** The largest letters at which every single name fits, the ones with "b2b" before them included. */
function widest(look: Look, acts: readonly Act[], print: (name: string) => string, font: string, italic?: boolean) {
  const lead = widthOf(B2B, look.body, true) * 0.62 + 0.24
  return Math.max(...acts.flatMap(({ artists }) => artists.map(({ name }, i) => widthOf(print(name), font, true, italic) + (i ? lead : 0))))
}

/** The days below each other, each as wide as `w`, with letters of `k` times the usual size. The names of days `beside` each other are of one size. */
function flow(look: Look, days: readonly { day: string; acts: Act[] }[], w: number, k: number, az: boolean, single?: boolean, beside = days) {
  const { head, body, between, sizes, fill } = look, [first, second, third] = sizes ?? [1, 1, 1], print = printer(look), rows: Row[] = []
  let y = 0, most = Infinity
  const add = (acts: readonly Act[], font: string, wanted: number, lead: number, tone: Row['tone'], under?: boolean, italic?: boolean) => {
    if (!acts.length) return
    const size = Math.floor(Math.min(wanted, most, w / widest(look, acts, print, font, italic))), { broken, whole, small } = measure(look, font, size, italic, under), gap = widthOf(` ${between} `, font, true) * size
    const put = (line: Piece[]) => { y += size * lead; rows.push({ y, size, font, line, tone, italic, under }); if (under && line.some(({ label }) => label)) y += small * 1.3 }
    // A set too long for one line has its lines for itself, between those of the others.
    let short: Piece[] = []
    const flush = () => { if (short.length) for (const line of single ? short.map((piece) => [piece]) : lines(short, short.map(whole), gap, w)) put(line); short = [] }
    for (const act of acts) { const pieces = broken(act, print, w); if (pieces.length < 2) short.push(...pieces); else { flush(); for (const piece of pieces) put([piece]) } }
    flush()
    y += size * 0.32
    // However narrow the page is for a headliner, nobody below is set larger.
    if (sizes) most = size * (tone === 1 ? 0.8 / (0.4 + 0.6 * first) : 0.9)
  }
  days.forEach(({ day, acts }, i) => {
    if (i) y += 26 * k + 10
    if (day) { const size = Math.round(Math.min(Math.max(28, 44 * k), ...beside.map((one) => w / widthOf(print(one.day), look.day?.font ?? body, true)))), room = size * (look.day?.room ?? 0); y += size + room; rows.push({ y, size, font: look.day?.font ?? body, line: [{ names: [print(day)] }], tone: 3, day: true }); y += size * 0.12 + room }
    if (az) { add([...acts].sort(byName), body, 60 * k, 1.28, 2); return }
    const of = (tier: Tier) => acts.filter((act) => act.tier === tier), large = Math.max(128 * k, 98 * k ** (sizes ? 0.78 : 0.85)) * first, lead = faceOf(head).cap + 0.26
    most = Infinity
    if (fill) for (const act of of(0)) { most = Infinity; add([act], head, fill * Math.min(1, k), lead, 1, true, look.headItalic); y -= rows.at(-1)!.size * 0.24 }
    else add(of(0), head, large, lead, 1, true, look.headItalic)
    if (fill && of(0).length) y += 14 * k + 6
    add(of(1), body, 58 * k ** 0.85 * second, 1.2, 2)
    add(of(2), body, 36 * k ** 0.6 * third, 1.28, 2)
  })
  return { rows, h: y }
}
const printer = ({ caps }: Look) => (name: string) => (caps ? name.toLocaleUpperCase('en-US') : name)

/** Letters smaller than this are not worth days beside each other, or a line for every set. */
const LEAST_BESIDE = 17, LEAST_SINGLE = 23, BESIDE_GAP = 34

/** Where every name goes: the largest type at which the whole bill fits its place. */
export function planBill(festival: FestivalDocument): BillPlan {
  const look = lookOf(festival.design), [, , w, h] = look.bill, { head, body } = look, print = printer(look)
  const days = daysOf(festival).map((day, i) => ({ day, acts: actsOn(festival, i) })).filter(({ acts }) => acts.length), az = festival.order === 'az'
  if (az && festival.days > 1 && days.length > 1) { // a column for each day, while the names stay readable
    const gap = 28, column = (w - gap * (days.length - 1)) / days.length, sorted = days.map(({ acts }) => [...acts].sort(byName))
    for (let size = Math.floor(Math.min(46, (h - 70) / Math.max(...sorted.map((acts) => acts.length)) / 1.24, column / widest(look, festival.acts, print, body))); size >= 19; size--) {
      const { broken } = measure(look, body, size), all = sorted.map((acts) => acts.flatMap((act) => broken(act, print, column))), most = Math.max(...all.map((one) => one.length))
      if (most * size * 1.24 > h - 70 + 1) continue
      const daySize = Math.floor(Math.min(48, ...days.map(({ day }) => column / widthOf(print(day), look.over ?? head, true))))
      return { rows: [], columns: days.map(({ day }, i) => ({ x: i * (column + gap), w: column, day: print(day), lines: all[i] })), size, daySize, h: 70 + most * size * 1.24 }
    }
  }
  const beside = look.side && !az && days.length > 1, least = (rows: readonly Row[]) => Math.min(...rows.filter(({ tone }) => tone === 2).map(({ size }) => size))
  const column = (w - BESIDE_GAP * (days.length - 1)) / days.length
  for (const [columns, single] of [[true, true], [true, false], [false, true]] as const) {
    if ((columns && !beside) || (single && !look.single)) continue
    for (let k = 1.7; k > 0.1; k *= 0.965) {
      const all = columns ? days.map((one, i) => { const { rows, h: high } = flow(look, [one], column, k, az, single, days); return { h: high, rows: rows.map((row) => ({ ...row, left: i * (column + BESIDE_GAP), w: column })) } }) : [flow(look, days, w, k, az, single)]
      const rows = all.flatMap((one) => one.rows), high = Math.max(0, ...all.map((one) => one.h))
      if (least(rows) < (single ? LEAST_SINGLE : LEAST_BESIDE)) break
      if (high <= h) return { rows, columns: null, size: 0, daySize: 0, h: high }
    }
  }
  let best: BillPlan = { rows: [], columns: null, size: 0, daySize: 0, h: 0 }
  for (let k = 1.7; k > 0.1; k *= 0.965) {
    best = { ...flow(look, days, w, k, az), columns: null, size: 0, daySize: 0 }
    if (best.h <= h) break
  }
  return best
}
export const billFits = (festival: FestivalDocument) => !posterLoaded(festival.design) || planBill(festival).h <= lookOf(festival.design).bill[3] + 1

/** The grounds are the slowest part and change only with design and colours. */
const grounds = new Map<string, HTMLCanvasElement>(), MOST_GROUNDS = 40
function groundOf(design: PosterDesign, color: number, width: number): HTMLCanvasElement {
  const key = `${design}${color}@${width}`, made = grounds.get(key)
  if (made) return made
  const canvas = canvasOf(width, (width * H) / W), x = penOf(canvas)
  x.scale(width / W, width / W)
  lookOf(design).ground(x, color, rnd(hash(design)))
  // One large ground at a time: a phone has no memory for more.
  if (width > 700) for (const [other, one] of grounds) if (one.width > 700) { one.width = one.height = 0; grounds.delete(other) }
  if (grounds.size > MOST_GROUNDS) grounds.delete(grounds.keys().next().value!)
  grounds.set(key, canvas)
  return canvas
}

export function drawPoster(x: Pen, festival: FestivalDocument, width: number, words = true) {
  const look = lookOf(festival.design), color = festival.color in look.letters ? festival.color : 0, letters = look.letters[color], title = festival.name.trim() || 'Untitled'
  x.save()
  x.drawImage(groundOf(festival.design, color, width), 0, 0, W, H)
  x.textBaseline = 'alphabetic'
  x.textAlign = 'left'
  const [left, top, w, h] = look.bill, align = look.left ? 'left' as const : 'center' as const
  if (look.paintTitle) look.paintTitle(x, title, color)
  else say(x, title, look.head, letters[0], look.title, { max: look.most ?? 220, min: 26, align, va: 'm', lh: faceOf(look.head).cap + 0.24, ...(look.caps && { caps: true }), ...(look.headItalic && { italic: true }) })
  if (words) {
    const plan = planBill(festival), spare = Math.max(0, h - plan.h), start = top + (look.stands === 'bottom' ? spare : look.left || look.stands ? 0 : (spare / 2) * 0.7)
    const from = (left: number, room: number, wide: number) => (look.left ? left : left + (room - wide) / 2)
    /** The sets of one line. Where nothing is joined or labeled it is set as one run, so the letters keep their distances. */
    const line = (all: Piece[], font: string, size: number, y: number, left: number, room: number, tone: 1 | 2 | 3, under?: boolean, italic?: boolean, ink = letters[tone]) => {
      const m = measure(look, font, size, italic, under), between = ` ${look.between} `, gap = widthOf(between, font, true) * size
      const run = (text: string, at: number) => {
        const put = (fill: string | CanvasGradient, dx = 0, dy = 0) => { x.fillStyle = fill; drawRun(x, text, font, at + dx, y + dy, size, true, italic) }
        if (tone === 1 && look.strike) look.strike(x, put, { top: y - size * faceOf(font).cap, bottom: y, size, color }); else put(ink)
      }
      if (all.every(({ names, on, label }) => names.length === 1 && !on && !label)) { const text = all.map(({ names }) => names[0]).join(between); run(text, from(left, room, widthOf(text, font, true, italic) * size)); return }
      const b2b = (at: number) => { x.fillStyle = letters[3]; drawRun(x, B2B, look.body, at, y, b2bSize(size), true) }
      const aside = (text: string, at: number, base: number, most: number) => { const small = m.small * Math.min(1, most / m.label(text)); x.fillStyle = letters[3]; drawRun(x, text, look.aside.font, at, base, small, false, look.aside.italic) }
      let at = from(left, room, all.reduce((sum, piece, i) => sum + Math.min(room, m.whole(piece)) + (i ? gap : 0), 0))
      all.forEach((piece, i) => {
        if (i) { run(between, at); at += gap }
        const place = Math.min(room, m.whole(piece)), { names, on, label } = piece
        let pen = under ? from(at, place, m.names(piece)) : at
        if (on) { b2b(pen); pen += m.joint + m.space }
        names.forEach((name, n) => {
          if (n) { b2b(pen + m.space); pen += m.joint + 2 * m.space }
          run(name, pen)
          pen += widthOf(name, font, true, italic) * size
        })
        if (label && under) aside(label, from(at, place, Math.min(place, m.label(label))), y + size * 0.12 + m.small * 0.86, place)
        else if (label) aside(label, names.length ? pen + m.space : at, y, room)
        at += place
      })
    }
    for (const column of plan.columns ?? []) {
      line([{ names: [column.day] }], look.over ?? look.head, plan.daySize, start + 44, left + column.x, column.w, 3)
      column.lines.forEach((piece, i) => line([piece], look.body, plan.size, start + 70 + (i + 0.84) * plan.size * 1.24, left + column.x, column.w, 2))
    }
    for (const { y, size, font, line: all, tone, italic, under, day, left: beside = 0, w: room = w } of plan.rows) {
      const base = start + y - size * 0.18
      if (day && look.day?.paint) { const wide = widthOf(all[0].names[0], font, true) * size; look.day.paint(x, [from(left + beside, room, wide), base, wide, room], size, color) }
      line(all, font, size, base, left + beside, room, tone, under, italic, day ? look.day?.ink?.[color] : undefined)
    }
  }
  maker(x, look.markInk?.[color] ?? letters[3], look.mark)
  x.restore()
}

export function posterPicture(festival: FestivalDocument, width: number): HTMLCanvasElement {
  const canvas = canvasOf(width, (width * H) / W), x = penOf(canvas)
  x.scale(width / W, width / W)
  drawPoster(x, festival, width)
  return canvas
}
