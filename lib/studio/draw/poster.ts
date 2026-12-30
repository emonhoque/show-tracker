import { canvasOf, hash, penOf, rnd, type Pen } from '@/lib/journal/draw/canvas'
import { drawRun, faceOf, isPosterFace, widthOf } from '@/lib/journal/draw/type'
import { actsOn, byName, daysOf, type Act, type FestivalDocument, type PosterDesign, type Tier } from '../festival'
import { POSTERS } from './posters'
import { H, W, type Box, type Look } from './posters/look'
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
interface Piece { names: string[]; on?: boolean; /** Goes on with a name that is longer than a line. */ more?: boolean; label?: string }
interface Row { y: number; size: number; font: string; line: Piece[]; tone: 1 | 2 | 3; italic?: boolean; /** Set labels stand under the names and not beside them. */ under?: boolean; /** Further down than usual, below letters that hang under the line. */ drop?: number; /** The column of its day, where days stand beside each other. */ left?: number; w?: number; day?: true }
export interface BillPlan { rows: Row[]; columns: { x: number; w: number; day: string; lines: Piece[] }[] | null; size: number; daySize: number; h: number; /** So many names that the painting makes room for them. */ tight?: boolean; /** The upper or lower edge of the bill's place is the festival's location. */ located?: 'top' | 'bottom' }

const B2B = 'b2b'
/** "b2b" and a label are smaller than the names, so the artists are read first; neither gets too small to read while the names are not. */
const b2bSize = (size: number) => size * 0.62
const asideSize = (size: number, under?: boolean) => (under ? Math.min(size * 0.62, Math.max(size * 0.32, 32)) : Math.min(size * 0.86, Math.max(size * 0.76, 15)))

/** Letters that hang under the line; a label below them keeps clear. */
const HANGS = /[gjpqyçşţQ,;()[\]{}]/
const dropOf = (names: readonly string[], size: number) => (names.some((name) => HANGS.test(name)) ? size * 0.17 : 0)

/** Measures the pieces of a bill in one lettering, at one size. */
function measure(look: Look, font: string, size: number, italic?: boolean, under?: boolean) {
  const joint = widthOf(B2B, look.body, true) * b2bSize(size), space = size * 0.24, small = asideSize(size, under) * (look.aside.larger ?? 1), aside = look.aside
  const name = (text: string) => widthOf(text, font, true, italic) * size
  const names = ({ names: all, on }: Piece) => all.reduce((sum, one) => sum + name(one), 0) + (all.length - 1) * (joint + 2 * space) + (on ? joint + space : 0)
  const label = (text: string) => widthOf(text, aside.font, false, aside.italic) * small
  /** Everything in one piece, or, where that is wider than `room`, whole names on lines of their own and the label with the last of them. A name wider than a line has several. */
  const broken = (act: Act, print: (name: string) => string, room: number): Piece[] => {
    const all: Piece[] = [], words = act.label?.trim()
    for (const { name: one } of act.artists) {
      const last = all.at(-1), more = last && { ...last, names: [...last.names, print(one)] }
      if (more && names(more) <= room) all[all.length - 1] = more
      else partsOf(print(one), name, room, last ? joint + space : 0).forEach((part, i) => all.push({ names: [part], ...(i ? { more: true } : last && { on: true }) }))
    }
    if (words) { const last = all.at(-1)!; if (under || names(last) + space + label(words) <= room) last.label = words; else all.push({ names: [], label: words }) }
    return all
  }
  const whole = (piece: Piece) => (!piece.label ? names(piece) : under ? Math.max(names(piece), label(piece.label)) : piece.names.length ? names(piece) + space + label(piece.label) : label(piece.label))
  return { joint, space, small, names, label, broken, whole }
}

/** Lines of whole pieces, about equally long. */
function lines<One>(pieces: readonly One[], wide: readonly number[], gap: number, room: number): One[][] {
  const fill = (limit: number) => {
    const all: One[][] = []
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

/** A name on as many lines as it needs, broken between its words, with `lead` kept free before the first. A single word wider than a line is divided. */
function partsOf(text: string, wide: (text: string) => number, room: number, lead: number): string[] {
  if (lead + wide(text) <= room + 0.01) return [text]
  const words = text.split(' ').flatMap((word, i) => {
    const free = room - (i ? 0 : lead)
    if (wide(word) <= free + 0.01) return [word]
    const letters = [...word], n = Math.ceil(letters.length / Math.ceil(wide(word) / (free * 0.86)))
    return Array.from({ length: Math.ceil(letters.length / n) }, (_, i) => `${letters.slice(i * n, (i + 1) * n).join('')}${(i + 1) * n < letters.length ? '-' : ''}`)
  })
  return lines(words, words.map((word, i) => wide(word) + (i ? 0 : lead)), wide(' '), room).map((line) => line.join(' '))
}

/** How wide the names are, or with `words` the longest word of each, in units of the size; the ones with "b2b" before them with it. */
function widthsOf(look: Look, acts: readonly Act[], print: (name: string) => string, font: string, italic?: boolean, words?: boolean) {
  const lead = widthOf(B2B, look.body, true) * 0.62 + 0.24, wide = (text: string) => widthOf(text, font, true, italic)
  return acts.flatMap(({ artists }) => artists.map(({ name }, i) => Math.max(...(words ? print(name).split(' ').map((word) => [...word].slice(0, LONG_WORD).join('')) : [print(name)]).map((part, n) => wide(part) + (i && !n ? lead : 0)))))
}
/** One very long name does not make all others small: below this part of the wanted size it is broken into lines instead. Only words longer than this are ever divided. */
const SHRINK = 0.62, LONG_WORD = 14
/** The width that most names stay within: of a few the longest, of many the longest but for a quarter of them, which may take two lines. */
const usual = (names: readonly number[]) => (names.length < 8 ? Math.max(...names) : [...names].sort((a, b) => a - b)[Math.floor(names.length * 0.75)])
function sizeFor(wanted: number, w: number, names: readonly number[], words: readonly number[], shrink = SHRINK) {
  const whole = w / usual(names)
  return Math.floor(whole >= wanted * shrink ? Math.min(wanted, whole) : Math.min(wanted, w / Math.max(...words)))
}

interface Way { az: boolean; /** A line for every set. */ single?: boolean; /** The days beside this one; their names are of one size. */ beside?: readonly { day: string; acts: Act[] }[]; /** How much smaller long names may make the others, where it is not the usual. */ shrink?: number; /** The size of the headliners where they alone fill the page, one word below the other. */ stacked?: number }

/** The days below each other, each as wide as `w`, with letters of `k` times the usual size. */
function flow(look: Look, days: readonly { day: string; acts: Act[] }[], w: number, k: number, { az, single, beside = days, stacked, shrink }: Way) {
  const { head, body, between, sizes, fill } = look, [first, second, third] = sizes ?? [1, 1, 1], print = printer(look), rows: Row[] = []
  let y = 0, most = Infinity
  /** The names of one tier have one size on all days: these are the widths it is found with. */
  const widths = new Map<Tier | 'az', readonly [number[], number[]]>()
  const add = (acts: readonly Act[], font: string, wanted: number, lead: number, tone: Row['tone'], tier: Tier | 'az', under?: boolean, italic?: boolean) => {
    if (!acts.length) return
    if (!widths.has(tier)) { const all = beside.flatMap((one) => (tier === 'az' ? one.acts : one.acts.filter((act) => act.tier === tier))); widths.set(tier, [widthsOf(look, all, print, font, italic), widthsOf(look, all, print, font, italic, true)]) }
    const [names, words] = look.fill && tone === 1 ? [widthsOf(look, acts, print, font, italic), widthsOf(look, acts, print, font, italic, true)] : widths.get(tier)!
    const size = tone === 1 && stacked ? stacked : sizeFor(Math.min(wanted, most), w, names, words, shrink), { broken, whole, small } = measure(look, font, size, italic, under), gap = widthOf(` ${between} `, font, true) * size
    const put = (line: Piece[]) => {
      const drop = under && line.some(({ label }) => label) ? dropOf(line.flatMap(({ names }) => names), size) : 0
      y += size * (line[0].more && tone > 1 ? lead - 0.08 : lead)
      rows.push({ y, size, font, line, tone, italic, under, ...(drop && { drop }) })
      if (under && line.some(({ label }) => label)) y += small * 1.3 + drop
    }
    // A set too long for one line has its lines for itself, between those of the others.
    let short: Piece[] = []
    const flush = () => { if (short.length) for (const line of single ? short.map((piece) => [piece]) : lines(short, short.map(whole), gap, w)) put(line); short = [] }
    for (const act of acts) { const pieces = broken(act, print, w); if (pieces.length < 2) short.push(...pieces); else { flush(); for (const piece of pieces) put([piece]) } }
    flush()
    y += size * 0.32
    // However full the page or long a name is, who plays last is seen first, and the middle before the undercard.
    most = size * (tone === 1 ? 0.74 : 0.82)
  }
  days.forEach(({ day, acts }, i) => {
    if (i) y += 26 * k + 10
    if (day) { const size = Math.round(Math.min(Math.max(28, 44 * k), ...beside.map((one) => w / widthOf(print(one.day), look.day?.font ?? body, true)))), room = size * (look.day?.room ?? 0); y += size + room; rows.push({ y, size, font: look.day?.font ?? body, line: [{ names: [print(day)] }], tone: 3, day: true }); y += size * 0.12 + room }
    if (az) { add([...acts].sort(byName), body, 60 * k, 1.28, 2, 'az'); return }
    const of = (tier: Tier) => acts.filter((act) => act.tier === tier), large = Math.max(128 * k, 98 * k ** (sizes ? 0.78 : 0.85)) * first, lead = faceOf(head).cap + 0.26
    most = Infinity
    if (fill) for (const act of of(0)) { most = Infinity; add([act], head, fill * Math.min(1, k), lead, 1, 0, true, look.headItalic); y -= rows.at(-1)!.size * 0.24 }
    else add(of(0), head, large, lead, 1, 0, true, look.headItalic)
    if (fill && of(0).length) y += 14 * k + 6
    add(of(1), body, 58 * k ** 0.85 * second, 1.2, 2, 1)
    add(of(2), body, 36 * k ** 0.6 * third, 1.28, 2, 2)
  })
  return { rows, h: y }
}
const printer = ({ caps }: Look) => (name: string) => (caps ? name.toLocaleUpperCase('en-US') : name)

/** Letters smaller than this are not worth days beside each other, or a line for every set. */
const LEAST_BESIDE = 17, LEAST_SINGLE = 23, BESIDE_GAP = 34

/** Where every name goes: the largest type at which the whole bill fits its place. */
export function planBill(festival: FestivalDocument): BillPlan {
  const look = lookOf(festival.design), located = festival.location?.trim() ? festival.locationAt ?? 'top' : undefined, room = (box: Box) => (located ? besidePlace(box, located) : box), plan = { ...planIn(look, festival, room(look.bill)), ...(located && { located }) }
  return (plan.columns ? plan.size : leastOf(plan.rows)) < LEAST_ROOMY ? { ...planIn(look, festival, room(look.tight.bill)), tight: true, ...(located && { located }) } : plan
}
/** The size of the undercard. */
const leastOf = (rows: readonly Row[]) => Math.min(...rows.filter(({ tone, day }) => tone === 2 && !day).map(({ size }) => size))
/** Below this size of the undercard a bill of several days is set in columns, and if that is not enough the names need the room more than the painting does. */
const LEAST_ROOMY = 18
/** The line of the location: how much of the bill's place it takes, and the largest letters in it. It stands where names would, so no painting is in its way. */
const PLACE = { room: 58, size: 34, wide: 0.8 }
const besidePlace = ([left, top, w, h]: Box, at: 'top' | 'bottom'): Box => [left, at === 'top' ? top + PLACE.room : top, w, h - PLACE.room]
/** The title, the location, the bill and the mark, on this poster. */
export function placesOf(look: Look, { tight, located }: Pick<BillPlan, 'tight' | 'located'>) {
  const all = { title: look.title, most: look.most, bill: look.bill, mark: look.mark, ...(tight && look.tight) }, [left, top, w, h] = all.bill, high = PLACE.size * 1.2
  return located ? { ...all, place: [left, located === 'top' ? top : top + h - high, w, high] as Box, bill: besidePlace(all.bill, located) } : { ...all, place: null }
}

function planIn(look: Look, festival: FestivalDocument, box: Box): BillPlan {
  const [, , w, h] = box, days = daysOf(festival).map((day, i) => ({ day, acts: actsOn(festival, i) })).filter(({ acts }) => acts.length), az = festival.order === 'az', plan = usualPlan(look, festival, box, days, az)
  // A headliner or two with the page to themselves: one word below the other, as large as they stand.
  const alone = az || look.fill || festival.acts.length > FEW || plan.h > h * 0.72 ? [] : days.flatMap(({ acts }) => acts.filter(({ tier }) => tier === 0)), now = plan.rows.find(({ tone, day }) => tone === 1 && !day)
  if (alone.length && now) {
    const words = Math.max(...widthsOf(look, alone, printer(look), look.head, look.headItalic, true))
    for (let size = Math.floor(Math.min(LARGEST, w / words)); size > now.size * 1.12; size -= 4) {
      const stacked = { ...flow(look, days, w, LARGE, { az, stacked: size }), columns: null, size: 0, daySize: 0 }
      if (stacked.h <= h * 0.94) return stacked
    }
  }
  return plan
}
/** So few entries that a headliner may fill the page, and the largest letters for it. */
const FEW = 4, LARGEST = 300

const LARGE = 1.7, SMALLEST = 0.1, STEP = 0.965, STRIDE = 6
/** The first plan that fits, from large letters to small ones: in strides, and from the last that was too large in steps. */
function largest(at: (k: number) => BillPlan | null | false): BillPlan | null {
  for (let n = 0; ; n += STRIDE) {
    const k = LARGE * STEP ** n, plan = k > SMALLEST ? at(k) : false
    if (plan === null) continue
    for (let m = n - STRIDE + 1; m < n; m++) { const finer = m > 0 && LARGE * STEP ** m > SMALLEST && at(LARGE * STEP ** m); if (finer) return finer }
    return plan || null
  }
}
function usualPlan(look: Look, festival: FestivalDocument, [, , w, h]: Box, days: { day: string; acts: Act[] }[], az: boolean): BillPlan {
  const { head, body } = look, print = printer(look)
  if (az && festival.days > 1 && days.length > 1) { // a column for each day, while the names stay readable
    const gap = 28, column = (w - gap * (days.length - 1)) / days.length, sorted = days.map(({ acts }) => [...acts].sort(byName))
    // The longest few may take two lines, so that they do not make everybody small.
    for (let size = Math.floor(Math.min(46, (h - 70) / Math.max(...sorted.map((acts) => acts.length)) / 1.24, column / usual(widthsOf(look, festival.acts, print, body)))); size >= 19; size--) {
      const { broken } = measure(look, body, size), all = sorted.map((acts) => acts.flatMap((act) => broken(act, print, column))), most = Math.max(...all.map((one) => one.length))
      if (most * size * 1.24 > h - 70 + 1) continue
      const daySize = Math.floor(Math.min(48, ...days.map(({ day }) => column / widthOf(print(day), look.over ?? head, true))))
      return { rows: [], columns: days.map(({ day }, i) => ({ x: i * (column + gap), w: column, day: print(day), lines: all[i] })), size, daySize, h: 70 + most * size * 1.24 }
    }
  }
  const beside = look.side && !az && days.length > 1
  /** Groups of days in columns, those of one group below each other. */
  const sideBySide = (groups: readonly (typeof days)[], k: number, single?: boolean) => {
    const column = (w - BESIDE_GAP * (groups.length - 1)) / groups.length
    return groups.map((group, i) => { const { rows, h: high } = flow(look, group, column, k, { az, single, beside: days }); return { h: high, rows: rows.map((row) => ({ ...row, left: i * (column + BESIDE_GAP), w: column })) } })
  }
  /** The bill, where it fits; `false` once its undercard is smaller than it is worth. */
  const planOf = (all: { rows: Row[]; h: number }[], least: number): BillPlan | null | false => {
    const rows = all.flatMap((one) => one.rows), high = Math.max(0, ...all.map((one) => one.h))
    return leastOf(rows) < least ? false : high <= h ? { rows, columns: null, size: 0, daySize: 0, h: high } : null
  }
  for (const [columns, single] of [[true, true], [true, false], [false, true]] as const) {
    if ((columns && !beside) || (single && !look.single)) continue
    const plan = largest((k) => planOf(columns ? sideBySide(days.map((one) => [one]), k, single) : [flow(look, days, w, k, { az, single })], single ? LEAST_SINGLE : LEAST_BESIDE))
    if (plan) return plan
  }
  const below = (shrink?: number) => largest((k) => planOf([flow(look, days, w, k, { az, shrink })], 0)) ?? { ...flow(look, days, w, SMALLEST, { az }), columns: null, size: 0, daySize: 0 }
  let best = below()
  // Much of the page is left: a long name made all others small, and is better broken.
  if (best.h < h * 0.86 && festival.acts.length > 8) { const other = below(0.96); if (leastOf(other.rows) > leastOf(best.rows)) best = other }
  // Several long days: their names and headliners take less of the page in columns, which leaves larger letters for everybody.
  const least = leastOf(best.rows)
  return (!az && days.length > 1 && least < LEAST_ROOMY && largest((k) => planOf(sideBySide(days.length === 4 ? [days.slice(0, 2), days.slice(2)] : days.map((one) => [one]), k), least * 1.08))) || best
}
export const billFits = (festival: FestivalDocument) => { if (!posterLoaded(festival.design)) return true; const plan = planBill(festival); return plan.h <= placesOf(lookOf(festival.design), plan).bill[3] + 1 }

/** The grounds are the slowest part and change only with design and colours. */
const grounds = new Map<string, HTMLCanvasElement>(), MOST_GROUNDS = 40
function groundOf(design: PosterDesign, color: number, width: number, tight = false): HTMLCanvasElement {
  const key = `${design}${color}${tight ? 't' : ''}@${width}`, made = grounds.get(key)
  if (made) return made
  const canvas = canvasOf(width, (width * H) / W), x = penOf(canvas)
  x.scale(width / W, width / W)
  lookOf(design).ground(x, color, rnd(hash(design)), tight)
  // One large ground at a time: a phone has no memory for more.
  if (width > 700) for (const [other, one] of grounds) if (one.width > 700) { one.width = one.height = 0; grounds.delete(other) }
  if (grounds.size > MOST_GROUNDS) grounds.delete(grounds.keys().next().value!)
  grounds.set(key, canvas)
  return canvas
}

/** On one line, however long it is, and never as wide as the names may be: some places are narrower at their edges. */
function sayPlace(x: Pen, look: Look, location: string, ink: string, [left, top, w, h]: Box) {
  const words = look.caps ? location.toLocaleUpperCase('en-US') : location, wide = widthOf(words, look.body, true), size = Math.min(PLACE.size, (w * PLACE.wide) / wide)
  x.fillStyle = ink
  drawRun(x, words, look.body, look.left ? left : left + (w - wide * size) / 2, top + h / 2 + (size * faceOf(look.body).cap) / 2, size, true)
}

export function drawPoster(x: Pen, festival: FestivalDocument, width: number, named = true) {
  const look = lookOf(festival.design), color = festival.color in look.letters ? festival.color : 0, letters = look.letters[color], words = festival.name.trim() || 'Untitled', plan = planBill(festival), { title, most, place, bill, mark } = placesOf(look, plan)
  x.save()
  x.drawImage(groundOf(festival.design, color, width, plan.tight), 0, 0, W, H)
  x.textBaseline = 'alphabetic'
  x.textAlign = 'left'
  const [left, top, w, h] = bill, align = look.left ? 'left' as const : 'center' as const
  if (look.paintTitle) look.paintTitle(x, words, color, title, most)
  else say(x, words, look.head, letters[0], title, { max: most ?? 220, min: 26, align, va: 'm', lh: faceOf(look.head).cap + 0.24, ...(look.caps && { caps: true }), ...(look.headItalic && { italic: true }) })
  if (named && place) sayPlace(x, look, festival.location!.trim(), letters[3], place)
  if (named) {
    const spare = Math.max(0, h - plan.h), start = top + (look.stands === 'bottom' ? spare : look.left || look.stands ? 0 : (spare / 2) * 0.7)
    const from = (left: number, room: number, wide: number) => (look.left ? left : left + (room - wide) / 2)
    /** The sets of one line. Where nothing is joined or labeled it is set as one run, so the letters keep their distances. */
    const line = (all: Piece[], font: string, size: number, y: number, left: number, room: number, tone: 1 | 2 | 3, under?: boolean, italic?: boolean, drop = 0, ink = letters[tone]) => {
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
        if (label && under) aside(label, from(at, place, Math.min(place, m.label(label))), y + drop + size * 0.12 + m.small * 0.86, place)
        else if (label) aside(label, names.length ? pen + m.space : at, y, room)
        at += place
      })
    }
    for (const column of plan.columns ?? []) {
      line([{ names: [column.day] }], look.over ?? look.head, plan.daySize, start + 44, left + column.x, column.w, 3)
      column.lines.forEach((piece, i) => line([piece], look.body, plan.size, start + 70 + (i + 0.84) * plan.size * 1.24, left + column.x, column.w, 2))
    }
    for (const { y, size, font, line: all, tone, italic, under, drop, day, left: beside = 0, w: room = w } of plan.rows) {
      const base = start + y - size * 0.18
      if (day && look.day?.paint) { const wide = widthOf(all[0].names[0], font, true) * size; look.day.paint(x, [from(left + beside, room, wide), base, wide, room], size, color) }
      line(all, font, size, base, left + beside, room, tone, under, italic, drop, day ? look.day?.ink?.[color] : undefined)
    }
  }
  maker(x, look.markInk?.[color] ?? letters[3], mark)
  x.restore()
}

export function posterPicture(festival: FestivalDocument, width: number): HTMLCanvasElement {
  const canvas = canvasOf(width, (width * H) / W), x = penOf(canvas)
  x.scale(width / W, width / W)
  drawPoster(x, festival, width)
  return canvas
}
