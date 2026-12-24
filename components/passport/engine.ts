// The Passport booklet: it lays the pages out, turns them (finger, mouse, keys, buttons) and presses new stamps. It owns the DOM inside its
// stage and nothing outside it, and destroy() leaves nothing behind (timers, frames, listeners, observers, blob addresses).

import { angleAt, easeInOut, easeOut, progressFor, shade, smooth } from '@/components/passport/leaf'
import { backEndpaper, buildCover, buildPage, make, stampBlock, type PageContext } from '@/components/passport/pages'
import { Pictures } from '@/components/passport/pictures'
import { plannedOutline, type StampFonts } from '@/components/passport/stamp-art'
import { prefersReducedMotion } from '@/lib/motion'
import { longDate, type BookStamp, type PassportBook, type PassportHolder } from '@/lib/passport-book'
import { planMoments, readSeen, splitDue, writeSeen, type SeenRecord } from '@/lib/passport-seen'
import type { Passport } from '@/lib/passport'

export interface BookletPlace { closed: boolean; pages: number[]; atStart: boolean; atEnd: boolean }

export interface BookletOptions {
  stage: HTMLElement
  accountId: string
  book: PassportBook
  passport: Passport
  holder: PassportHolder
  fonts: StampFonts
  /** Resolves when those fonts are here, or are not coming. The closed cover does without them; stamps are drawn after it. */
  lettering: Promise<unknown>
  /** Open at this page at once (coming back from a show). */
  startPage: number | null
  onPlace: (place: BookletPlace) => void
  onSay: (text: string) => void
  onStamp: (stamp: BookStamp) => void
}

interface Strip { element: HTMLElement; shades: HTMLElement[] }
interface Leaf { element: HTMLElement; strips: Strip[]; width: number; strip: number; rigid: boolean; low: number; high: number }
interface Turn {
  leaf: Leaf; low: number; high: number; home: number
  /** 0 with the leaf on the right, 1 with it on the left. */
  p: number; goal: number; to: 0 | 1 | null; dragging: boolean; frame: number
  settled: ((finished: boolean) => void) | null
}
interface Drag { id: number; x: number; y: number; startX: number; forward: boolean; trail: [time: number, x: number][]; on: boolean; turn: Turn | null }

/** One page on phones, two from this stage width. */
const SPREAD_FROM = 900
/** A finger that starts this close to the screen's side belongs to the system's back gesture. */
const SYSTEM_EDGE = 20
/** A tap this close to the book's outer edge turns the page. */
const EDGE_TAP = 44
const COVER = -1, BACK = -2

export class Booklet {
  private pos = 0
  private turn: Turn | null = null
  private sequence = 0
  private size = { spread: false, half: 0, height: 0, rim: 0, page: 0, pageHeight: 0, stage: 0 }
  private nodes = new Map<number, HTMLElement>()
  private leaves = new Map<string, Leaf>()
  private restTimer: ReturnType<typeof setTimeout> | undefined
  private greetTimer: ReturnType<typeof setTimeout> | undefined
  private presses = new Set<() => void>()
  private drag: Drag | null = null
  private lastDrag = 0
  private gone = false
  /** The page has nothing to scroll, so the booklet keeps the finger. */
  private held = false
  private record: SeenRecord
  private seen: Set<string>
  private waiting: Set<string>
  private turnTo: BookStamp | null
  private pictures: Pictures
  private context: PageContext
  private lettered = false
  /** A page with outlines was built before the fonts came: its outlines were measured with others. */
  private mismeasured = false
  private listeners = new AbortController()
  private observer: ResizeObserver | null = null

  private bookEl = make('div', 'pb-book')
  private shaker = make('div', 'pb-shaker')
  private floor = make('div', 'pb-floor')
  private left = half('left')
  private right = half('right')
  private leafHost = make('div')
  private effects = make('div', 'pb-effects')
  private cover: HTMLElement

  constructor(private options: BookletOptions) {
    const { book, passport, holder, fonts, accountId, stage } = options
    this.record = readSeen(accountId)
    const moments = planMoments(this.record, book.visited.map((stamp) => stamp.key), book.newest?.key ?? null)
    this.waiting = moments.waiting
    this.turnTo = moments.turnTo && options.startPage === null ? book.newest : null
    this.seen = new Set(book.visited.map((stamp) => stamp.key).filter((key) => !this.waiting.has(key)))
    this.pictures = new Pictures(fonts, options.lettering, (stamp, url) => this.showPicture(stamp, url))
    void options.lettering.then(() => {
      if (this.gone) return
      this.lettered = true
      if (this.mismeasured && !this.turn && !this.presses.size) this.rest()
    })
    this.context = {
      book, passport, holder, fonts, waiting: this.waiting, print: this.pictures.print,
      picture: (image, stamp) => {
        image.dataset.art = String(book.stamps.indexOf(stamp))
        const url = this.pictures.stamp(stamp)
        if (url) image.src = url
      },
    }
    this.cover = buildCover(holder)
    this.shaker.append(this.floor, this.left.element, make('div', 'pb-spine'), this.right.element, this.leafHost, this.effects)
    this.bookEl.append(this.shaker)
    stage.replaceChildren(this.bookEl)
    this.pictures.tile('fibre', 220, 0.1, 2.4, 11, (image) => stage.style.setProperty('--pb-fibre', image))
    this.pictures.tile('leather', 256, 0.13, 1.6, 5, (image) => stage.style.setProperty('--pb-leather', image))
    this.measure()
    if (options.startPage !== null) { this.pos = this.positionOf(Math.min(options.startPage, this.lastPage)); this.saveOpening(); this.rest(); this.arrive(true) }
    this.listen()
  }

  destroy() {
    this.gone = true
    this.sequence++
    this.listeners.abort()
    this.observer?.disconnect()
    clearTimeout(this.restTimer)
    clearTimeout(this.greetTimer)
    if (this.turn) { cancelAnimationFrame(this.turn.frame); this.turn.settled?.(false); this.turn = null }
    for (const end of [...this.presses]) end()
    this.pictures.destroy()
    this.nodes.clear()
    this.leaves.clear()
    this.options.stage.replaceChildren()
    for (const name of ['--pb-fibre', '--pb-leather', 'touch-action']) this.options.stage.style.removeProperty(name)
  }

  // ---- Positions. Phone: 0 is the cover, then one page each. Wide: 0 is the cover, then two pages each.
  private get lastPage() { return this.options.book.pages.length - 1 }
  private get lastPosition() { return this.size.spread ? Math.ceil((this.lastPage + 1) / 2) : this.lastPage }
  private positionOf(page: number) { return this.size.spread ? Math.floor(page / 2) + 1 : page }
  private rightOf(pos: number) { if (pos === 0) return COVER; const page = this.size.spread ? 2 * pos - 1 : pos; return page > this.lastPage ? BACK : page }
  private leftOf(pos: number) { return this.size.spread && pos > 0 ? 2 * pos - 2 : null }
  private pagesAt(pos: number) { return [this.leftOf(pos), this.rightOf(pos)].filter((page): page is number => page !== null && page > 0) }

  // ---- What the controls call.
  next() { this.go(this.target() + 1) }
  previous() { this.go(this.target() - 1) }
  openPage(page: number) { this.turnTo = null; this.go(this.positionOf(page)) }
  picture(stamp: BookStamp) { return this.pictures.stamp(stamp) ?? null }
  outline(stamp: BookStamp) { return plannedOutline(stamp, this.options.fonts) }
  get page(): number | null { return this.pagesAt(this.pos)[0] ?? null }
  private target() { const { turn } = this; return turn && turn.to !== null ? (turn.to ? turn.high : turn.low) : this.pos }

  // ---- Pages at rest.
  private node(page: number): HTMLElement {
    if (page === COVER) return this.cover
    let node = this.nodes.get(page)
    if (!node) {
      const content = page === BACK ? null : this.options.book.pages[page]
      if (!this.lettered && content?.kind === 'city' && content.stamps.some((stamp) => stamp.planned)) this.mismeasured = true
      node = content ? buildPage(content, page, this.size.spread && page % 2 === 0, this.context) : backEndpaper(this.context)
      this.nodes.set(page, node)
    }
    return node
  }
  private fill(side: Half, page: number | null) {
    side.slot.classList.toggle('pb-full', page === COVER)
    const node = page === null ? null : this.node(page)
    if (side.slot.firstChild !== node || side.slot.childNodes.length > 1) side.slot.replaceChildren(...(node ? [node] : []))
  }
  private clear(pages: boolean) {
    if (pages) this.nodes.clear()
    this.leaves.forEach((leaf) => leaf.element.remove())
    this.leaves.clear()
  }
  private rest() {
    const { pos, left, right } = this
    // Never under a reader's focus: outlines with other letters are better than a lost place.
    if (this.mismeasured && this.lettered && !this.shaker.contains(document.activeElement)) { this.mismeasured = false; this.clear(true) }
    this.fill(right, this.rightOf(pos))
    this.fill(left, this.leftOf(pos))
    left.element.hidden = !this.size.spread || pos === 0
    right.stack.hidden = this.size.spread && (this.rightOf(pos) === BACK || this.rightOf(pos) >= this.lastPage)
    left.stack.hidden = this.leftOf(pos) === 0
    left.cast.style.opacity = right.cast.style.opacity = '0'
    this.shift(pos ? 1 : 0)
    this.pictures.moving = false
    this.pictures.want([pos, pos + 1, pos - 1].flatMap((at) => (at >= 0 && at <= this.lastPosition ? this.stampsAt(at) : [])))
    const pages = this.pagesAt(pos)
    this.options.onPlace({ closed: pos === 0, pages, atStart: pos === 0, atEnd: pos === this.lastPosition })
    this.prepare()
  }
  /** Builds the two leaves that may turn next, once the page is still, and lets go of everything far away. */
  private prepare() {
    clearTimeout(this.restTimer)
    this.restTimer = setTimeout(() => {
      if (this.turn || this.presses.size) return
      if (this.pos < this.lastPosition) this.leafBetween(this.pos, this.pos + 1)
      if (this.pos > 0) this.leafBetween(this.pos - 1, this.pos)
      this.leaves.forEach((leaf, key) => { if (leaf.low !== this.pos && leaf.high !== this.pos) { leaf.element.remove(); this.leaves.delete(key) } })
      const near = new Set([this.pos - 1, this.pos, this.pos + 1].flatMap((at) => [this.leftOf(at), at >= 0 ? this.rightOf(at) : null]))
      for (const page of [...this.nodes.keys()]) if (!near.has(page)) this.nodes.delete(page)
    }, 260)
  }
  private stampsAt(pos: number): BookStamp[] {
    return this.pagesAt(pos).flatMap((page) => { const content = this.options.book.pages[page]; return content.kind === 'city' ? content.stamps : [] })
  }
  private showPicture(stamp: BookStamp, url: string) {
    const selector = `img[data-art="${this.options.book.stamps.indexOf(stamp)}"]`
    for (const root of new Set([this.shaker as HTMLElement, ...this.nodes.values()])) for (const image of root.querySelectorAll<HTMLImageElement>(selector)) if (!image.src) image.src = url
  }
  private shift(open: number, wide = open) {
    if (!this.size.spread) { this.bookEl.style.transform = this.floor.style.transform = ''; return }
    this.bookEl.style.transform = `translate3d(${(open - 1) * this.size.half / 2}px,0,0)`
    this.floor.style.transform = `scaleX(${0.5 + Math.max(0, wide) / 2})`
  }

  private measure() {
    const { stage } = this.options
    const width = stage.clientWidth, spread = width >= SPREAD_FROM, ratio = 358 / 512
    // What is around the book keeps its place: booklet.css works out the room it leaves (--room). On a short phone the page scrolls.
    const room = parseFloat(getComputedStyle(stage).maxHeight) - 30
    const half = Math.floor(spread ? Math.min((width - 96) / 2, room * ratio, 500) : Math.min(width - 30, Math.max(270, room * ratio), 520))
    const unit = half / 358, page = this.pagesAt(this.pos)[0] ?? 1, before = this.size
    const rim = Math.round(8 * unit), height = Math.round(512 * unit)
    this.size = { spread, half, height, rim, page: half - rim, pageHeight: height - 2 * rim, stage: width }
    const sizes = {
      '--hw': half, '--hh': height, '--rim': rim, '--pw': half - rim, '--ph': height - 2 * rim, '--u': (half - rim) / 350, '--bw': spread ? 2 * half : half + 6, '--spine': spread ? half : 6,
      '--rad': 13 * unit, '--prad': 8 * unit, '--persp': spread ? 2600 : 1700, '--po': spread ? half : half / 2,
    }
    for (const [name, value] of Object.entries(sizes)) this.bookEl.style.setProperty(name, `${value}px`)
    stage.classList.toggle('pb-spread', spread)
    this.pictures.setScale((half - rim) / 350)
    this.stopPressing()
    if (this.turn) this.abandon(this.turn)
    if (before.stage && before.spread !== spread && this.pos) this.pos = this.positionOf(page)
    this.clear(before.spread !== spread)
    this.rest()
    this.holdFinger()
  }

  /** When the page has nothing to scroll, a finger on the booklet only turns pages: a slanted swipe is not taken for a scroll. */
  private holdFinger() {
    const page = document.documentElement
    this.held = page.scrollHeight <= page.clientHeight + 1
    this.options.stage.style.touchAction = this.zoomed ? 'auto' : this.held ? 'pinch-zoom' : ''
  }

  // ---- The turning leaf.
  private leafBetween(low: number, high: number): Leaf {
    const key = `${low}-${high}`, known = this.leaves.get(key)
    if (known) return known
    const { spread, half, page, height, pageHeight, rim } = this.size
    const rigid = low === 0, count = rigid ? 1 : spread ? 10 : 9, width = rigid ? half : page, strip = width / count, tall = rigid ? height : pageHeight
    const front = this.node(this.rightOf(low))
    let back: HTMLElement
    if (rigid) {
      const paper = this.node(0).cloneNode(true) as HTMLElement
      paper.classList.add('pb-verso')
      paper.style.inset = `${rim}px 0 ${rim}px ${rim}px`
      back = make('div', 'pb-cover-inside', make('div', 'pb-board pb-board-back'), paper)
    } else if (spread) back = this.node(this.leftOf(high)!)
    else { back = make('div', 'pb-page pb-verso'); back.style.setProperty('--pb-print', this.pictures.print('back')) }
    const element = make('div', 'pb-leaf')
    element.inert = true
    element.setAttribute('aria-hidden', 'true')
    const strips = Array.from({ length: count }, (_, i): Strip => {
      const face = (content: HTMLElement, className: string, side: 'left' | 'right') => {
        const inner = make('div', 'pb-in', content.cloneNode(true))
        inner.style.cssText = `${side}:${-i * strip}px;width:${width}px;height:${tall}px`
        return make('div', `pb-face ${className}`, inner, make('div', 'pb-shade pb-shade-a'), make('div', 'pb-shade pb-shade-z'))
      }
      const holder = make('div', 'pb-strip', face(front, 'pb-front', 'left'), face(back, 'pb-back', 'right'))
      holder.style.cssText = `left:var(--spine);top:${rigid ? 0 : rim}px;width:${strip + (i < count - 1 ? 0.6 : 0)}px;height:${tall}px`
      element.append(holder)
      return { element: holder, shades: [...holder.querySelectorAll<HTMLElement>('.pb-shade')] }
    })
    this.leafHost.append(element)
    const leaf: Leaf = { element, strips, width, strip, rigid, low, high }
    this.leaves.set(key, leaf)
    return leaf
  }
  private draw(leaf: Leaf, p: number) {
    const count = leaf.strips.length, { page, spread } = this.size
    let x = 0, z = 0.5
    leaf.strips.forEach(({ element, shades }, i) => {
      const angle = angleAt(p, (i + 0.5) / count, leaf.rigid)
      const near = shade(angleAt(p, i / count, leaf.rigid)), far = shade(angleAt(p, (i + 1) / count, leaf.rigid))
      element.style.transform = `translate3d(${x.toFixed(2)}px,0,${z.toFixed(2)}px) rotateY(${(-angle * 180 / Math.PI).toFixed(3)}deg)`
      x += Math.cos(angle) * leaf.strip
      z += Math.sin(angle) * leaf.strip
      const front = angle < Math.PI / 2
      ;[front ? near : 0, front ? far : 0, front ? 0 : far * 0.8, front ? 0 : near * 0.8].forEach((value, n) => { shades[n].style.opacity = value.toFixed(3) })
    })
    const edge = x / leaf.width, lift = Math.min(1, Math.sin(Math.PI * p) * 1.6)
    this.right.cast.style.opacity = lift.toFixed(3)
    this.right.shadow.style.transform = `translate3d(${Math.max(0, edge) * page}px,0,0)`
    this.left.cast.style.opacity = edge < 0 ? lift.toFixed(3) : '0'
    this.left.shadow.style.transform = `translate3d(${Math.min(0, edge) * page}px,0,0)`
    if (!spread) leaf.element.style.opacity = p < 0.6 ? '1' : Math.max(0, 1 - (p - 0.6) / 0.32).toFixed(3)
    if (leaf.low === 0) this.shift(smooth(p), -Math.cos(Math.PI * p))
  }
  private begin(low: number, high: number, p: number): Turn {
    clearTimeout(this.restTimer)
    const leaf = this.leafBetween(low, high)
    if (this.shaker.contains(document.activeElement)) this.options.stage.focus({ preventScroll: true })
    this.leaves.forEach((other) => other.element.classList.toggle('pb-on', other === leaf))
    this.draw(leaf, p)
    this.fill(this.right, this.rightOf(high))
    if (low > 0) { this.fill(this.left, this.leftOf(low)); this.left.element.hidden = !this.size.spread } else this.left.element.hidden = true
    this.right.stack.hidden = false
    this.pictures.moving = true
    return (this.turn = { leaf, low, high, home: this.pos, p, goal: p, to: null, dragging: false, frame: 0, settled: null })
  }
  private end(turn: Turn, pos: number, finished: boolean) {
    cancelAnimationFrame(turn.frame)
    this.turn = null
    this.pos = pos
    turn.leaf.element.classList.remove('pb-on')
    if (finished) this.rest()
    turn.settled?.(finished)
  }
  /** Puts a moving page down where it was going. */
  private finish(turn: Turn) { this.end(turn, turn.to ? turn.high : turn.to === 0 ? turn.low : turn.home, true) }
  private abandon(turn: Turn) { this.drag = null; this.end(turn, turn.to ? turn.high : turn.to === 0 ? turn.low : turn.home, false) }
  private settle(turn: Turn, to: 0 | 1, duration: number, ease: (k: number) => number): Promise<boolean> {
    cancelAnimationFrame(turn.frame)
    turn.to = to
    turn.dragging = false
    const from = turn.p, start = performance.now()
    return new Promise((resolve) => {
      turn.settled = resolve
      const step = (now: number) => {
        const k = Math.min(1, Math.max(0, (now - start) / duration))
        turn.p = from + (to - from) * ease(k)
        this.draw(turn.leaf, turn.p)
        if (k < 1) turn.frame = requestAnimationFrame(step)
        else this.finish(turn)
      }
      turn.frame = requestAnimationFrame(step)
    })
  }
  private async go(wanted: number) {
    if (this.turn?.dragging || this.gone) return
    const mine = ++this.sequence, to = Math.max(0, Math.min(this.lastPosition, wanted))
    if (this.turn) this.finish(this.turn)
    this.stopPressing()
    if (to === this.pos) { this.arrive(); return }
    // Turned to its page by itself only from the first opening, never when the member comes back to the holder's page.
    if (this.pos === 0) this.saveOpening(); else this.turnTo = null
    if (prefersReducedMotion()) {
      if (this.shaker.contains(document.activeElement)) this.options.stage.focus({ preventScroll: true })
      this.pos = to
      this.rest()
      this.shaker.animate?.([{ opacity: 0 }, { opacity: 1 }], { duration: 160, easing: 'ease-out' })
      this.arrive()
      return
    }
    // The cover opens and closes on its own; a jump further than one page is one turn.
    if ((this.pos === 0 && to > 1) || (to === 0 && this.pos > 1)) { if (!await this.turnOnce(1) || mine !== this.sequence) return }
    if (await this.turnOnce(to) && mine === this.sequence) this.arrive()
  }
  private turnOnce(to: number) {
    const low = Math.min(this.pos, to), high = Math.max(this.pos, to), forward = to > this.pos
    return this.settle(this.begin(low, high, forward ? 0 : 1), forward ? 1 : 0, low === 0 ? 900 : this.size.spread ? 860 : 760, easeInOut)
  }

  /** After a page settles: say where we are, and press what is new on it. */
  private arrive(quiet = false) {
    if (this.gone) return
    const { book } = this.options, pages = this.pagesAt(this.pos)
    if (!quiet) this.options.onSay(this.pos === 0 ? 'Cover, closed' : pages.map((page) => `Page ${page}, ${book.pages[page].label}`).join('. '))
    clearTimeout(this.greetTimer)
    const reduced = prefersReducedMotion(), shown = this.stampsAt(this.pos)
    const { press, appear } = splitDue(shown.map((stamp) => stamp.key), this.waiting)
    for (const key of appear) this.settleStamp(shown.find((stamp) => stamp.key === key)!)
    if (press.length) {
      this.turnTo = null
      const due = press.map((key) => shown.find((stamp) => stamp.key === key)!)
      this.greetTimer = setTimeout(() => this.pressNext(due), reduced ? 60 : 320)
    } else if (this.turnTo && this.pos === 1) {
      const { page } = this.turnTo
      this.greetTimer = setTimeout(() => { this.turnTo = null; this.go(this.positionOf(page)) }, reduced ? 900 : 1500)
    }
  }

  // ---- New stamps.
  /** The booklet has been opened: what is not waiting to be pressed counts as seen from now on. */
  private saveOpening() {
    const known = this.record instanceof Set ? this.record : null
    if (!known || this.seen.size !== known.size) writeSeen(this.options.accountId, this.seen)
  }
  private settleStamp(stamp: BookStamp) {
    if (!this.waiting.delete(stamp.key)) return
    this.seen.add(stamp.key)
    writeSeen(this.options.accountId, this.seen)
    const button = this.buttonOf(stamp)
    button?.classList.remove('pb-waiting')
    button?.removeAttribute('tabindex')
    this.clear(false)
  }
  private buttonOf(stamp: BookStamp) { return this.nodes.get(stamp.page)?.querySelector<HTMLElement>(`[data-stamp="${this.options.book.stamps.indexOf(stamp)}"]`) ?? null }
  private stopPressing() { clearTimeout(this.greetTimer); for (const end of [...this.presses]) end() }

  private async pressNext(due: BookStamp[]) {
    const [stamp, ...later] = due, mine = this.sequence
    if (!stamp) return
    await this.pictures.ready(stamp)
    if (this.gone || this.turn || mine !== this.sequence) return
    this.press(stamp)
    if (later.length) this.greetTimer = setTimeout(() => this.pressNext(later), prefersReducedMotion() ? 260 : 1150)
  }
  private press(stamp: BookStamp) {
    const button = this.buttonOf(stamp)
    const ink = button?.querySelector<HTMLElement>('.pb-ink'), bloom = button?.querySelector<HTMLElement>('.pb-bloom')
    if (!button || !ink) return
    const say = () => this.options.onSay(`${stamp.name} stamped. First visit ${longDate(stamp.shows[0].printed)}.`)
    if (prefersReducedMotion() || typeof button.animate !== 'function') {
      this.settleStamp(stamp)
      bloom?.remove()
      ink.animate?.([{ opacity: 0 }, { opacity: 1 }], { duration: 200 })
      this.prepare()
      say()
      return
    }
    const at = button.querySelector('.pb-art')!.getBoundingClientRect(), base = this.shaker.getBoundingClientRect()
    const tool = stampBlock(stamp, this.context.picture), turn = `${stamp.spec.rotation.toFixed(2)}deg`
    tool.style.left = `${at.left + at.width / 2 - base.left}px`
    tool.style.top = `${at.top + at.height / 2 - base.top}px`
    this.effects.append(tool)
    const HIT = 420, TOTAL = 1120, animations: Animation[] = []
    const run = (element: Element, frames: Keyframe[], timing: KeyframeAnimationOptions) => { animations.push(element.animate(frames, { fill: 'both', ...timing })) }
    const when = (ms: number) => ms / TOTAL
    const pose = (y: number, scale: number, lean = 0) => `translate3d(0,${y}px,0) rotate(calc(${turn} + ${lean}deg)) scale(${scale})`
    run(tool, [
      { transform: pose(-150, 1.75, 7), opacity: 0, offset: 0, easing: 'cubic-bezier(.3,0,.4,1)' }, { transform: pose(-70, 1.42, 4), opacity: 1, offset: when(190), easing: 'cubic-bezier(.6,0,1,.7)' },
      { transform: pose(0, 0.985), opacity: 1, offset: when(HIT), easing: 'ease-out' }, { transform: pose(0, 1), opacity: 1, offset: when(HIT + 70), easing: 'linear' },
      { transform: pose(0, 1.002, -0.7), opacity: 1, offset: when(HIT + 210), easing: 'cubic-bezier(.5,0,.8,.4)' }, { transform: pose(-70, 1.3, -4), opacity: 1, offset: when(HIT + 440), easing: 'cubic-bezier(.3,.2,.6,1)' },
      { transform: pose(-210, 1.6, -8), opacity: 1, offset: when(HIT + 590), easing: 'linear' }, { transform: pose(-270, 1.7, -9), opacity: 0, offset: 1 },
    ], { duration: TOTAL })
    const fall = (y: number, opacity: number, scale: number) => ({ transform: `translate3d(${y * 0.25}px,${y}px,0) scale(${scale})`, opacity })
    run(tool.querySelector('.pb-tool-shadow')!, [
      { ...fall(90, 0.1, 1.1), offset: 0 }, { ...fall(48, 0.3, 1.05), offset: when(190), easing: 'cubic-bezier(.6,0,1,.7)' }, { ...fall(3, 0.75, 1), offset: when(HIT) },
      { ...fall(3, 0.75, 1), offset: when(HIT + 210) }, { ...fall(60, 0.3, 1.05), offset: when(HIT + 440) }, { ...fall(120, 0, 1.1), offset: 1 },
    ], { duration: TOTAL })
    run(this.shaker, [
      { transform: 'none' }, { transform: 'translate3d(0,4px,0) rotate(.35deg)', offset: 0.16 }, { transform: 'translate3d(0,-2px,0) rotate(-.2deg)', offset: 0.42 },
      { transform: 'translate3d(0,1px,0) rotate(.08deg)', offset: 0.7 }, { transform: 'none' },
    ], { duration: 300, delay: HIT, easing: 'ease-out', fill: 'none' })
    run(ink, [{ opacity: 0 }, { opacity: 1 }], { duration: 20, delay: HIT + 40 })
    run(ink, [{ transform: 'scale(1.012)' }, { transform: 'none' }], { duration: 700, delay: HIT + 260, easing: 'ease-out', fill: 'none' })
    if (bloom) {
      run(bloom, [
        { opacity: 0, transform: 'scale(.99)', offset: 0 }, { opacity: 0.95, transform: 'scale(1)', offset: 0.08 }, { opacity: 0.8, transform: 'scale(1.015)', offset: 0.4 }, { opacity: 0, transform: 'scale(1.05)', offset: 1 },
      ], { duration: 1700, delay: HIT + 40, easing: 'ease-out' })
    }
    const buzz = setTimeout(() => { try { navigator.vibrate?.(18) } catch { /* not available */ } }, HIT)
    const end = () => {
      if (!this.presses.delete(end)) return
      clearTimeout(buzz)
      clearTimeout(timer)
      tool.remove()
      bloom?.remove()
      this.settleStamp(stamp)
      animations.forEach((animation) => animation.cancel())
      if (!this.gone && !this.presses.size && !this.turn) this.prepare()
    }
    const timer = setTimeout(() => { end(); say() }, HIT + 1760)
    this.presses.add(end)
  }

  // ---- Finger, mouse, keys.
  private listen() {
    const { stage } = this.options, { signal } = this.listeners
    stage.addEventListener('pointerdown', this.onDown, { signal })
    stage.addEventListener('pointermove', this.onMove, { signal })
    stage.addEventListener('pointerup', (event) => this.onUp(event, false), { signal })
    stage.addEventListener('pointercancel', (event) => this.onUp(event, true), { signal })
    stage.addEventListener('dragstart', (event) => event.preventDefault(), { signal })
    stage.addEventListener('click', this.onClick, { signal })
    document.addEventListener('keydown', this.onKey, { signal })
    window.addEventListener('resize', () => { if (this.gone) return; if (this.size.spread) this.measure(); else this.holdFinger() }, { signal })
    // Zoomed in, a finger moves the page under the glass and never turns it.
    window.visualViewport?.addEventListener('resize', () => this.holdFinger(), { signal })
    if (typeof ResizeObserver !== 'undefined') {
      this.observer = new ResizeObserver(() => { if (stage.clientWidth && stage.clientWidth !== this.size.stage) this.measure() })
      this.observer.observe(stage)
    }
  }
  private get zoomed() { return (window.visualViewport?.scale ?? 1) > 1.05 }

  private onDown = (event: PointerEvent) => {
    if (event.button || this.drag || this.zoomed) return
    if (event.pointerType === 'touch' && (event.clientX < SYSTEM_EDGE || event.clientX > document.documentElement.clientWidth - SYSTEM_EDGE)) return
    if (this.turn && !this.turn.dragging) this.finish(this.turn)
    this.drag = { id: event.pointerId, x: event.clientX, y: event.clientY, startX: event.clientX, forward: true, trail: [], on: false, turn: null }
  }
  private onMove = (event: PointerEvent) => {
    const { drag, pos, size } = this
    if (!drag || event.pointerId !== drag.id) return
    if (!drag.on) {
      const dx = event.clientX - drag.x, dy = event.clientY - drag.y
      if (Math.abs(dx) < 9 || Math.abs(dx) < Math.abs(dy) * (this.held ? 0.6 : 1.2)) return
      const forward = dx < 0
      if (forward ? pos === this.lastPosition : pos === 0) return
      this.stopPressing()
      this.sequence++
      this.turnTo = null
      if (pos === 0) this.saveOpening()
      Object.assign(drag, { on: true, forward, startX: event.clientX })
      try { this.options.stage.setPointerCapture(event.pointerId) } catch { /* the pointer is already gone */ }
      if (!prefersReducedMotion()) {
        const turn = drag.turn = this.begin(forward ? pos : pos - 1, forward ? pos + 1 : pos, forward ? 0 : 1)
        turn.dragging = true
        this.follow(turn)
      }
    }
    drag.trail.push([event.timeStamp, event.clientX])
    if (drag.trail.length > 6) drag.trail.shift()
    if (!drag.turn) return
    // The free edge keeps up with the finger, a little faster when it was taken far from that edge.
    const { leaf } = drag.turn, width = leaf.width, spine = this.bookEl.getBoundingClientRect().left + (size.spread ? size.half : 6), from = drag.startX - spine, move = event.clientX - drag.startX
    let edge: number
    if (size.spread) edge = (drag.forward ? width : -width) + move * Math.min(2, Math.max(1, 2 * width / Math.max(60, drag.forward ? from + width : width - from)))
    else if (drag.forward) edge = width + move * Math.min(2.2, Math.max(1, 1.3 * width / Math.max(60, from)))
    else edge = -0.15 * width + move * Math.min(2.4, Math.max(1, 1.15 * width / Math.max(80, width - Math.max(60, from))))
    drag.turn.goal = progressFor(Math.max(-1, Math.min(1, edge / width)), leaf.strips.length, leaf.rigid)
  }
  private follow(turn: Turn) {
    const step = () => {
      if (this.turn !== turn || turn.to !== null) return
      turn.p += (turn.goal - turn.p) * 0.42
      this.draw(turn.leaf, turn.p)
      turn.frame = requestAnimationFrame(step)
    }
    turn.frame = requestAnimationFrame(step)
  }
  private async onUp(event: PointerEvent, lost: boolean) {
    const { drag } = this
    if (!drag || event.pointerId !== drag.id) return
    this.drag = null
    if (!drag.on) return
    this.lastDrag = performance.now()
    const a = drag.trail[0], b = drag.trail.at(-1), moved = event.clientX - drag.startX
    const speed = a && b && b[0] > a[0] && event.timeStamp - b[0] < 90 ? (b[1] - a[1]) / (b[0] - a[0]) : 0
    const { turn } = drag
    if (!turn) { if (!lost && Math.abs(moved) > 40) this.go(this.pos + (drag.forward ? 1 : -1)); return }
    if (this.turn !== turn) return
    let to: 0 | 1 = Math.abs(speed) > 0.32 ? (speed < 0 ? 1 : 0) : drag.forward ? (turn.goal > 0.3 ? 1 : 0) : (turn.goal < 0.7 ? 0 : 1)
    if (lost) to = drag.forward ? 0 : 1
    const mine = this.sequence
    if (await this.settle(turn, to, Math.max(190, 620 * Math.pow(Math.abs(to - turn.p), 0.7)), easeOut) && mine === this.sequence) this.arrive()
  }
  private onClick = (event: MouseEvent) => {
    if (performance.now() - this.lastDrag < 60 || !(event.target instanceof Element)) return
    if (event.target.closest('.pb-cover')) { this.go(1); return }
    const button = event.target.closest<HTMLElement>('.pb-stamp')
    if (button) {
      const stamp = this.options.book.stamps[Number(button.dataset.stamp)]
      if (this.turn || !stamp || this.waiting.has(stamp.key)) return
      clearTimeout(this.greetTimer)
      button.focus({ preventScroll: true })
      this.options.onStamp(stamp)
      return
    }
    if (event.detail === 0 || this.zoomed || this.pos === 0) return
    const box = this.bookEl.getBoundingClientRect()
    if (event.clientX > box.right - EDGE_TAP) this.next()
    else if (event.clientX < box.left + EDGE_TAP) this.previous()
  }
  private onKey = (event: KeyboardEvent) => {
    const step = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0
    if (!step || event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
    const { target } = event, section = this.options.stage.closest('section') ?? this.options.stage
    // Only for the booklet: not while another control, a field or a dialog has the keys.
    if (!(target instanceof Node) || !(target === document.body || section.contains(target)) || document.querySelector('[role="dialog"][data-state="open"]')) return
    event.preventDefault()
    if (step > 0) this.next(); else this.previous()
  }
}

interface Half { element: HTMLElement; slot: HTMLElement; stack: HTMLElement; cast: HTMLElement; shadow: HTMLElement }
function half(side: 'left' | 'right'): Half {
  const slot = make('div', 'pb-slot'), stack = make('div', 'pb-stack'), shadow = make('i'), cast = make('div', 'pb-cast', shadow)
  return { element: make('div', `pb-half pb-${side}`, make('div', 'pb-board'), stack, slot, cast), slot, stack, cast, shadow }
}
