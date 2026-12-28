import { PAGE, photoIdsOf, type PhotoPiece, type Piece } from '@/lib/journal/document'
import { canvasOf, clamp, penOf } from '@/lib/journal/draw/canvas'
import { blendOf, drawGround, drawPiece, isShown, reachOf } from '@/lib/journal/draw/card'
import { designOf } from '@/lib/journal/draw/designs'
import { aligned, duplicate, isChoosable, isPlaced, keepOnPage, nameOf, panned, pieceOf, setPiece, sized, sizeLimit, snapTurn, swapPhotos, widened } from '@/lib/journal/edit'
import type { Editor } from './session'

/*
 * The card on the screen, to be touched. Every piece lies on a layer of its own, painted by the code that also makes the saved image, so
 * moving one costs nothing but a transform. Fingers, pen, mouse, wheel and keyboard all end in the same few changes of the editor.
 *
 *   one finger    on a piece: move it; on a photo in its frame: move the photo, or drop it on another photo to swap both
 *   two fingers   on the chosen piece: size and turn it (a photo in its frame: closer); on nothing: the whole card closer
 *   corner, side  handles of the chosen piece: size and turn; width of words
 *   tap           choose; again: write, or choose a photo
 */

const { w: W, h: H } = PAGE
interface Point { x: number; y: number }
interface View { s: number; x: number; y: number }
interface Pair extends Point { d: number; a: number }
type Gesture =
  | { kind: 'press'; from: Point; hit: Piece | null; was: string | null; wrote: boolean }
  | { kind: 'idle' }
  | { kind: 'drag' | 'side' | 'corner'; from: Point; piece: Piece; k: number }
  | { kind: 'crop'; from: Point; piece: PhotoPiece; over: PhotoPiece | null }
  | { kind: 'pan'; from: Point; view: View }
  | { kind: 'zoom'; pair: Pair; view: View }
  | { kind: 'pinch'; pair: Pair; middle: Point; piece: Piece; k: number }
  | { kind: 'closer'; pair: Pair; piece: PhotoPiece }

/** Below this a press is a tap. */
const SLOP = 7
const REPAINT_AFTER_MS = 120
const element = (tag: string, className = '') => { const made = document.createElement(tag); made.className = className; return made }

interface Layer { el: HTMLElement; canvas: HTMLCanvasElement; key: string }

export class Stage {
  private readonly card = element('div', 'jc-card')
  private readonly ground = canvasOf(1, 1)
  private readonly frame = element('div', 'jc-chosen')
  private readonly layers = new Map<string, Layer>()
  private groundKey = ''
  private view: View = { s: 0.3, x: 0, y: 0 }
  private closer = false
  private late: ReturnType<typeof setTimeout> | undefined
  private readonly fingers = new Map<number, Point>()
  private gesture: Gesture | null = null
  private shown = { layout: null as unknown, pictures: -1, selected: null as string | null, writing: false }
  private readonly off = new AbortController()
  private readonly observer: ResizeObserver
  private readonly unwatch: () => void

  constructor(private readonly root: HTMLElement, private readonly editor: Editor, private readonly tools: { onCloser: (closer: boolean) => void; wide: () => boolean; pickPhoto: () => void }) {
    this.ground.className = 'jc-ground'
    this.card.append(this.ground)
    this.frame.hidden = true
    this.frame.append(this.handle('corner'), this.handle('side'))
    root.prepend(this.card, this.frame)
    this.listen()
    this.observer = new ResizeObserver(() => this.fit())
    this.observer.observe(root)
    this.unwatch = editor.watch(() => this.follow())
    this.fit()
    this.paint()
  }
  end() {
    this.off.abort(); this.observer.disconnect(); this.unwatch(); clearTimeout(this.late)
    this.card.remove(); this.frame.remove()
    for (const { canvas } of this.layers.values()) canvas.width = canvas.height = 0
  }
  private handle(kind: string) { const handle = element('i'); handle.dataset.handle = kind; return handle }
  focus() { this.root.focus({ preventScroll: true }) }

  /** The editor changed: only what differs is painted. */
  private follow() {
    const { layout, pictures, selected, writing } = this.editor.state, { shown } = this
    if (writing !== shown.writing || (writing && layout !== shown.layout)) { this.shown = { layout, pictures, selected, writing }; this.fit(true); this.paint(); return }
    if (layout === shown.layout && pictures === shown.pictures && selected === shown.selected) return
    this.shown = { layout, pictures, selected, writing }
    this.paint()
  }

  // ---- Showing

  private fitted(): View {
    const w = this.root.clientWidth, h = this.root.clientHeight, space = this.tools.wide() ? 14 : 9, s = Math.max(0.05, Math.min((w - 2 * space) / W, (h - 2 * space) / H))
    return { s, x: (w - W * s) / 2, y: (h - H * s) / 2 }
  }
  /** The whole card, or while writing the words as large as they fit. */
  fit(smoothly = false) {
    const w = this.root.clientWidth, h = this.root.clientHeight, whole = this.fitted(), piece = this.editor.state.writing ? this.editor.chosen : undefined
    if (!w || !h) return
    if (piece) {
      const s = clamp(Math.min((w - 24) / piece.w, (h - 16) / Math.max(piece.h, 60), 1), whole.s, 1.1), left = w - 8 - W * s
      this.view = { s, x: W * s < w ? (w - W * s) / 2 : clamp(w / 2 - piece.x * s, Math.min(8, left), Math.max(8, left)), y: h / 2 - piece.y * s }
    } else if (!this.closer) this.view = whole
    this.place(smoothly)
    this.repaintSoon()
  }
  whole() { this.setCloser(false); this.fit(true) }
  private setCloser(closer: boolean) { if (this.closer !== closer) { this.closer = closer; this.tools.onCloser(closer) } }
  private place(smoothly = false) {
    const { s, x, y } = this.view
    this.card.classList.toggle('jc-ease', smoothly)
    this.card.style.transform = `translate(${x}px,${y}px) scale(${s})`
    this.paintFrame()
  }
  private repaintSoon() { clearTimeout(this.late); this.late = setTimeout(() => this.paint(), REPAINT_AFTER_MS) }
  private density() { return Math.ceil(clamp(this.view.s * (window.devicePixelRatio || 1), 0.4, 2.6) * 5) / 5 }

  /** All of the card again, for example after a font arrived. */
  redraw() { this.groundKey = ''; for (const layer of this.layers.values()) layer.key = ''; this.paint() }
  paint() {
    const { layout } = this.editor.state, view = this.editor.view(), density = this.density(), [first] = photoIdsOf(layout)
    const groundKey = JSON.stringify([layout.design, layout.bare, layout.paper, layout.colors, density, layout.paper === 'photo' && first && [first, Boolean(view.photo(first))]])
    if (this.groundKey !== groundKey) {
      this.groundKey = groundKey
      const k = Math.min(density, 1.6)
      this.ground.width = W * k; this.ground.height = H * k
      const x = penOf(this.ground)
      x.scale(k, k)
      drawGround(x, view)
    }
    const there = new Set(layout.pieces.map(({ id }) => id))
    for (const [id, { el }] of this.layers) if (!there.has(id)) { el.remove(); this.layers.delete(id) }
    let last: Element = this.ground
    for (const piece of layout.pieces) {
      const { el } = this.paintLayer(piece, density)
      if (last.nextSibling !== el) last.after(el)
      last = el
    }
    this.paintFrame()
  }
  private paintLayer(piece: Piece, density = this.density()): Layer {
    const { layout } = this.editor.state, view = this.editor.view()
    let layer = this.layers.get(piece.id)
    if (!layer) {
      const el = element('div', 'jc-layer'), canvas = canvasOf(1, 1)
      el.dataset.piece = piece.id
      el.append(canvas)
      if (isChoosable(piece, layout)) { el.tabIndex = 0; el.setAttribute('role', 'button') } else el.setAttribute('aria-hidden', 'true')
      layer = { el, canvas, key: '' }
      this.layers.set(piece.id, layer)
    }
    const { el, canvas } = layer, { x, y, w, h, rot, ...look } = piece, shown = isShown(piece, layout)
    // Letters that a photo is seen through are part of that photo.
    const letters = piece.kind === 'photo' && piece.mask ? layout.pieces.find((other) => other.kind === 'text' && other.slot === piece.mask) : undefined
    const key = JSON.stringify([look, w, h, layout.colors, density, shown, piece.kind === 'photo' && piece.photo && Boolean(view.photo(piece.photo)), letters, letters && [x, y]])
    if (layer.key !== key) {
      layer.key = key
      const reach = reachOf(piece)
      canvas.width = Math.max(1, (w + 2 * reach) * density); canvas.height = Math.max(1, (h + 2 * reach) * density)
      canvas.style.cssText = `width:${w + 2 * reach}px;height:${h + 2 * reach}px;left:${-reach}px;top:${-reach}px`
      if (shown) {
        const pen = penOf(canvas)
        pen.scale(density, density)
        pen.translate(w / 2 + reach, h / 2 + reach)
        drawPiece(pen, piece, view)
      }
      el.style.mixBlendMode = blendOf(piece, layout) ?? 'normal'
      if (el.tabIndex === 0) el.setAttribute('aria-label', nameOf(piece))
    }
    if (el.tabIndex === 0) el.setAttribute('aria-pressed', String(piece.id === this.editor.state.selected))
    el.style.width = `${w}px`; el.style.height = `${h}px`
    el.style.transform = `translate(${x - w / 2}px,${y - h / 2}px) rotate(${rot}deg)`
    return layer
  }
  private paintFrame(k = 1) {
    const piece = this.editor.chosen, { layout, writing } = this.editor.state, { s, x, y } = this.view
    this.frame.hidden = !piece || writing
    if (!piece || writing) return
    const w = piece.w * k * s, h = piece.h * k * s, free = !isPlaced(piece, layout) && !piece.locked
    this.frame.style.cssText = `width:${w}px;height:${h}px;transform:translate(${piece.x * s + x - w / 2}px,${piece.y * s + y - h / 2}px) rotate(${piece.rot}deg)`
    this.frame.dataset.locked = String(Boolean(piece.locked))
    this.frame.dataset.free = String(free)
    this.frame.dataset.kind = piece.kind
    this.frame.dataset.low = String(h < 56)
  }

  // ---- A step of a movement

  private movedTo(piece: Piece) { this.editor.move(setPiece(this.editor.state.layout, piece)) }
  /** While a piece is sized, its picture is stretched; it is painted anew when the finger leaves. */
  private stretch(piece: Piece, k: number) {
    const layer = this.layers.get(piece.id)
    if (layer) layer.el.style.transform = `translate(${piece.x - piece.w / 2}px,${piece.y - piece.h / 2}px) rotate(${piece.rot}deg) scale(${k})`
    this.paintFrame(k)
  }
  private turning(piece: Piece, k: number) {
    // Not told to anybody yet: only this layer moves, with the size still the old one.
    this.shown.layout = setPiece(this.editor.state.layout, piece)
    this.editor.move(this.shown.layout as typeof this.editor.state.layout)
    this.stretch(piece, k)
  }
  private settle(gesture: Gesture) {
    if (!('k' in gesture) || gesture.k === 1) return
    const piece = this.editor.chosen
    if (piece) { this.shown.layout = null; this.movedTo(sized(piece, gesture.k)) }
    gesture.k = 1
  }
  private guide(lines: readonly { across: boolean; at: number }[]) {
    for (const old of this.root.querySelectorAll('.jc-guide')) old.remove()
    const { s, x, y } = this.view
    for (const { across, at } of lines) {
      const line = element('i', 'jc-guide')
      line.style.cssText = across ? `left:${x + at * s}px;top:${y}px;width:1.5px;height:${H * s}px` : `top:${y + at * s}px;left:${x}px;height:1.5px;width:${W * s}px`
      this.root.append(line)
    }
  }
  /** Marks the photo that something is held over. */
  hold(piece: Piece | null) { for (const [id, { el }] of this.layers) el.classList.toggle('jc-over', id === piece?.id) }

  // ---- Where something is

  private local(event: { clientX: number; clientY: number }): Point { const r = this.root.getBoundingClientRect(); return { x: event.clientX - r.left, y: event.clientY - r.top } }
  private onCard({ x, y }: Point): Point { return { x: (x - this.view.x) / this.view.s, y: (y - this.view.y) / this.view.s } }
  /** The place on the card under a point of the screen, or null outside the stage. */
  spotAt(clientX: number, clientY: number): Point | null {
    const r = this.root.getBoundingClientRect()
    return clientX < r.left || clientX > r.right || clientY < r.top || clientY > r.bottom ? null : this.onCard(this.local({ clientX, clientY }))
  }
  photoAt(clientX: number, clientY: number, placed = false): PhotoPiece | null {
    return this.pieceAt(clientX, clientY, (piece) => piece.kind === 'photo' && (!placed || Boolean(piece.slot))) as PhotoPiece | null
  }
  /** The topmost piece under a point. Drawn marks count only where there is ink, so a photo inside a drawn circle can still be tapped. */
  private pieceAt(clientX: number, clientY: number, only: (piece: Piece) => boolean = () => true): Piece | null {
    const { layout, selected } = this.editor.state
    for (const under of document.elementsFromPoint(clientX, clientY)) {
      const id = under.closest<HTMLElement>('.jc-layer')?.dataset.piece, piece = id && pieceOf(layout, id)
      if (!piece || !isChoosable(piece, layout) || !only(piece)) continue
      if ((piece.kind === 'mark' || piece.kind === 'stamp') && piece.id !== selected && !this.hasInk(piece, this.local({ clientX, clientY }))) continue
      return piece
    }
    return null
  }
  private hasInk(piece: Piece, point: Point): boolean {
    const { canvas } = this.layers.get(piece.id)!, reach = reachOf(piece), at = this.onCard(point), a = (-piece.rot * Math.PI) / 180, dx = at.x - piece.x, dy = at.y - piece.y
    const k = canvas.width / (piece.w + 2 * reach), x = (dx * Math.cos(a) - dy * Math.sin(a) + piece.w / 2 + reach) * k, y = (dx * Math.sin(a) + dy * Math.cos(a) + piece.h / 2 + reach) * k
    const near = Math.max(3, Math.round((15 / this.view.s) * k)), { data } = penOf(canvas).getImageData(Math.round(x - near), Math.round(y - near), 2 * near, 2 * near)
    let ink = 0
    for (let i = 3; i < data.length; i += 16) if (data[i] > 50 && ++ink >= 4) return true
    return false
  }

  // ---- Fingers, pen and mouse

  private pair(): Pair {
    const [a, b] = [...this.fingers.values()]
    return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, d: Math.hypot(a.x - b.x, a.y - b.y) || 1, a: Math.atan2(b.y - a.y, b.x - a.x) }
  }
  private listen() {
    const { signal } = this.off, { root } = this, on = <K extends keyof HTMLElementEventMap>(type: K, heard: (event: HTMLElementEventMap[K]) => void, more: AddEventListenerOptions = {}) => root.addEventListener(type, heard, { signal, ...more })
    on('pointerdown', (event) => this.down(event))
    on('pointermove', (event) => this.moved(event))
    on('pointerup', (event) => this.up(event))
    on('pointercancel', (event) => this.up(event))
    on('wheel', (event) => this.wheel(event), { passive: false })
    on('focusin', (event) => {
      const id = (event.target as HTMLElement).closest<HTMLElement>('.jc-layer')?.dataset.piece
      if (id && !this.fingers.size && (event.target as HTMLElement).matches(':focus-visible')) this.editor.select(id)
    })
    on('dragover', (event) => { event.preventDefault(); this.hold(this.photoAt(event.clientX, event.clientY)) })
    on('dragleave', () => this.hold(null))
    on('drop', (event) => {
      event.preventDefault()
      this.hold(null)
      void this.editor.addFiles([...(event.dataTransfer?.files ?? [])].filter(({ type }) => type.startsWith('image/')), this.photoAt(event.clientX, event.clientY) ?? undefined)
    })
    // Safari's own zoom of the page, which would run beside a pinch.
    document.addEventListener('gesturestart', (event) => event.preventDefault(), { signal })
    window.addEventListener('keydown', (event) => this.key(event), { signal })
  }

  private down(event: PointerEvent) {
    if (event.button > 0 || (event.target as HTMLElement).closest('button') || this.fingers.size > 1) return
    event.preventDefault()
    this.root.focus({ preventScroll: true })
    try { this.root.setPointerCapture(event.pointerId) } catch { /* gone already */ }
    const point = this.local(event), { selected, writing, layout } = this.editor.state, piece = this.editor.chosen
    this.fingers.set(event.pointerId, point)
    if (this.fingers.size === 2) {
      if (writing) return
      if (this.gesture) this.settle(this.gesture)
      this.guide([]); this.hold(null)
      const pair = this.pair(), placed = piece && isPlaced(piece, layout), usable = piece && !piece.locked
      this.gesture = usable && placed && piece.kind === 'photo' && piece.photo ? { kind: 'closer', pair, piece }
        : usable && !placed ? { kind: 'pinch', pair, middle: this.onCard(pair), piece, k: 1 } : { kind: 'zoom', pair, view: this.view }
      return
    }
    const handle = (event.target as HTMLElement).closest<HTMLElement>('[data-handle]')?.dataset.handle
    if (handle && piece) { this.gesture = { kind: handle as 'side' | 'corner', from: point, piece, k: 1 }; return }
    this.gesture = { kind: 'press', from: point, hit: this.pieceAt(event.clientX, event.clientY), was: selected, wrote: writing }
  }

  private moved(event: PointerEvent) {
    if (!this.fingers.has(event.pointerId) || !this.gesture) return
    const point = this.local(event), { editor } = this
    this.fingers.set(event.pointerId, point)
    if (event.cancelable) event.preventDefault()
    if (this.gesture.kind === 'press') {
      const { from, hit, wrote } = this.gesture
      if (Math.hypot(point.x - from.x, point.y - from.y) < SLOP) return
      const placed = hit && isPlaced(hit, editor.state.layout)
      if (wrote) this.gesture = { kind: 'idle' }
      else if (hit && !hit.locked && (!placed || (hit.kind === 'photo' && hit.photo))) {
        editor.select(hit.id)
        this.gesture = placed ? { kind: 'crop', from, piece: hit as PhotoPiece, over: null } : { kind: 'drag', from, piece: hit, k: 1 }
      } else this.gesture = this.closer ? { kind: 'pan', from, view: this.view } : { kind: 'idle' }
    }
    const { gesture, view } = this
    switch (gesture.kind) {
      case 'drag': {
        const dragged = { ...gesture.piece, x: gesture.piece.x + (point.x - gesture.from.x) / view.s, y: gesture.piece.y + (point.y - gesture.from.y) / view.s }, met = aligned(dragged, editor.state.layout, 9 / view.s)
        this.guide(met.lines)
        this.movedTo(keepOnPage(met.piece))
        return
      }
      case 'corner': {
        const { piece, from } = gesture, middle = { x: piece.x * view.s + view.x, y: piece.y * view.s + view.y }
        gesture.k = sizeLimit(piece, Math.hypot(point.x - middle.x, point.y - middle.y) / (Math.hypot(from.x - middle.x, from.y - middle.y) || 1))
        const turn = Math.atan2(point.y - middle.y, point.x - middle.x) - Math.atan2(from.y - middle.y, from.x - middle.x)
        this.turning({ ...piece, rot: snapTurn(piece.rot + (turn * 180) / Math.PI) }, gesture.k)
        return
      }
      case 'side': {
        const { piece, from } = gesture, a = (piece.rot * Math.PI) / 180
        if (piece.kind === 'text') this.movedTo(widened(piece, ((point.x - from.x) * Math.cos(a) + (point.y - from.y) * Math.sin(a)) / view.s))
        return
      }
      case 'crop': {
        const { piece, from } = gesture, size = piece.photo && editor.pictures.sizeOf(piece.photo)
        if (size) this.movedTo(panned(piece, size, (point.x - from.x) / view.s, (point.y - from.y) / view.s))
        gesture.over = piece.mask ? null : this.pieceAt(event.clientX, event.clientY, (other) => other.kind === 'photo' && Boolean(other.slot) && other.id !== piece.id) as PhotoPiece | null
        this.hold(gesture.over)
        return
      }
      case 'pan': this.view = { ...gesture.view, x: gesture.view.x + point.x - gesture.from.x, y: gesture.view.y + point.y - gesture.from.y }; this.place(); return
      case 'zoom': if (this.fingers.size === 2) { const pair = this.pair(); this.zoomTo(gesture.view, (gesture.view.s * pair.d) / gesture.pair.d, gesture.pair, pair) } return
      case 'pinch': {
        if (this.fingers.size !== 2) return
        const { piece, middle } = gesture, pair = this.pair(), k = sizeLimit(piece, pair.d / gesture.pair.d), at = this.onCard(pair), rot = snapTurn(piece.rot + ((pair.a - gesture.pair.a) * 180) / Math.PI)
        const a = ((rot - piece.rot) * Math.PI) / 180, ox = (piece.x - middle.x) * k, oy = (piece.y - middle.y) * k
        gesture.k = k
        this.turning(keepOnPage({ ...piece, rot, x: at.x + ox * Math.cos(a) - oy * Math.sin(a), y: at.y + ox * Math.sin(a) + oy * Math.cos(a) }), k)
        return
      }
      case 'closer': {
        if (this.fingers.size !== 2) return
        const { piece } = gesture, pair = this.pair(), size = editor.pictures.sizeOf(piece.photo!)
        if (size) this.movedTo(panned(piece, size, (pair.x - gesture.pair.x) / view.s, (pair.y - gesture.pair.y) / view.s, pair.d / gesture.pair.d))
      }
    }
  }

  private up(event: PointerEvent) {
    if (!this.fingers.delete(event.pointerId) || !this.gesture) return
    const { gesture, editor } = this
    if (this.fingers.size === 1) { this.settle(gesture); this.gesture = { kind: 'idle' }; editor.commit(); return }
    if (this.fingers.size) return
    this.gesture = null
    this.guide([])
    this.hold(null)
    this.settle(gesture)
    if (gesture.kind === 'crop' && gesture.over && event.type === 'pointerup') {
      const before = setPiece(editor.state.layout, gesture.piece), other = pieceOf(before, gesture.over.id) as PhotoPiece
      editor.edit(swapPhotos(before, gesture.piece, other), { selected: other.id })
      editor.telling.say('Photos swapped')
    } else if (gesture.kind === 'press') { if (event.type === 'pointerup') this.tap(gesture) } else {
      editor.commit()
      editor.set({}) // the tools show the new size
      this.paint()
    }
  }

  private tap({ hit, was, wrote }: Extract<Gesture, { kind: 'press' }>) {
    const { editor } = this
    if (wrote) { editor.endWriting(); if (!hit || hit.id === was) return }
    if (!hit) { editor.select(null); return }
    if (hit.id === was) {
      if (hit.kind === 'text' && !hit.locked) editor.write(hit.id)
      if (hit.kind === 'photo' && !hit.photo) this.tools.pickPhoto()
      return
    }
    editor.select(hit.id)
    if (hit.kind === 'text' && hit.hint !== undefined && !hit.runs.some(({ t }) => t.trim())) editor.write(hit.id)
    if (hit.kind === 'photo' && !hit.photo) editor.open('photos')
  }

  private zoomTo(from: View, s: number, before: Point, now: Point) {
    const least = this.fitted().s, next = clamp(s, least, least * 5), k = next / from.s
    this.setCloser(next > least * 1.03)
    this.view = this.closer ? { s: next, x: now.x - (before.x - from.x) * k, y: now.y - (before.y - from.y) * k } : this.fitted()
    this.place()
    this.repaintSoon()
  }
  private wheel(event: WheelEvent) {
    if (this.editor.state.writing) return
    event.preventDefault()
    const point = this.local(event)
    if (event.ctrlKey || !this.closer) { this.zoomTo(this.view, this.view.s * Math.exp(-event.deltaY / 400), point, point); return }
    this.view = { ...this.view, x: this.view.x - event.deltaX, y: this.view.y - event.deltaY }
    this.place()
  }

  // ---- Keyboard

  private key(event: KeyboardEvent) {
    // A menu or a dialog of the editor has the keyboard to itself.
    if (event.defaultPrevented || document.querySelector('[role="dialog"], [role="alertdialog"], [role="menu"]')) return
    const { editor } = this, { layout, writing } = editor.state, key = event.key.toLowerCase(), target = event.target as HTMLElement, meta = event.ctrlKey || event.metaKey
    if (writing && key === 'escape') { event.preventDefault(); editor.endWriting(); this.root.focus({ preventScroll: true }); return }
    if (target.closest('input, textarea, select')) return
    if (meta && (key === 'z' || key === 'y')) { event.preventDefault(); editor.travel(key === 'y' || event.shiftKey ? 1 : -1); return }
    const piece = editor.chosen
    if (!piece) return
    if (key === 'escape') { editor.select(null); this.root.focus({ preventScroll: true }); return }
    if (target.closest('button')) return
    const { locked } = piece, placed = isPlaced(piece, layout), used = () => event.preventDefault()
    if (key === 'enter' || key === ' ') { used(); if (piece.kind === 'text') { if (!locked) editor.write(piece.id) } else if (piece.kind === 'photo') this.tools.pickPhoto(); return }
    if (locked) return
    if (key === 'delete' || key === 'backspace') { used(); editor.remove(); this.root.focus({ preventScroll: true }); return }
    if (meta && key === 'd') { used(); const copy = duplicate(layout, piece.id); if (copy) editor.edit(copy.layout, { selected: copy.id }); return }
    if (meta) return
    const way = { arrowleft: [-1, 0], arrowright: [1, 0], arrowup: [0, -1], arrowdown: [0, 1] }[key]
    if (way) {
      used()
      const by = event.shiftKey ? 40 : 6
      if (!placed) editor.replace(keepOnPage({ ...piece, x: piece.x + way[0] * by, y: piece.y + way[1] * by }))
      else if (piece.kind === 'photo' && piece.photo) editor.replace({ ...piece, px: clamp(piece.px - way[0] * 0.04, 0, 1), py: clamp(piece.py - way[1] * 0.04, 0, 1) })
    } else if (key === '+' || key === '=' || key === '-') {
      used()
      const k = key === '-' ? 1 / 1.08 : 1.08
      if (!placed) editor.replace(sized(piece, sizeLimit(piece, k)))
      else if (piece.kind === 'photo' && piece.photo) editor.replace({ ...piece, zoom: clamp(piece.zoom * k, 1, 5) })
    } else if ((key === '[' || key === ']') && !placed) { used(); editor.replace({ ...piece, rot: piece.rot + (key === '[' ? -3 : 3) }) }
  }

  /** The design of the card changes: its pieces come in softly. */
  deal() {
    if (!designOf(this.editor.state.layout.design)) return
    this.card.classList.remove('jc-deal')
    void this.card.offsetWidth
    this.card.classList.add('jc-deal')
  }
}
