import { LIMITS, PAGE, photoIdsOf, wordsIn, type CardFacts, type CardLayout, type Palette, type PhotoPiece, type Piece, type TextPiece } from '@/lib/journal/document'
import { keepDraft, type Draft } from '@/lib/journal/drafts'
import { drawPicture, type CardView } from '@/lib/journal/draw/card'
import { paletteOf } from '@/lib/journal/draw/color'
import { DESIGNS, designOf, redesign } from '@/lib/journal/draw/designs'
import { NOTES } from '@/lib/journal/draw/marks'
import {
  addPiece, emptyPlaces, fillPlaces, freeSpot, holdsMore, isPlaced, nameOf, ownStamp, photoAt, pieceOf, putPhoto, removePiece, setPiece, stickerAt, surprise, textAt, typed, withColors, WORD_STYLES,
} from '@/lib/journal/edit'
import { dayWords } from '@/lib/journal/facts'
import { widthOf } from '@/lib/journal/draw/type'
import { canvasFile } from '@/lib/artwork/canvas'
import { readPicked, readPoster, type Pictures } from '@/lib/journal/photos'

// One card while it is open in the editor: its document, what is chosen, Undo, and the draft on the device. The stage (stage.ts) and the tools
// around it only show this and call it; nothing else changes the card.

export type Panel = 'photos' | 'words' | 'stickers' | 'colors' | 'look' | 'frame' | 'style' | 'color' | 'write'

/** What Undo goes back to. */
interface Content { layout: CardLayout; spare: readonly string[]; notes: string }
export interface EditorState extends Content {
  selected: string | null
  panel: Panel | null
  /** The chosen words are being written. */
  writing: boolean
  /** The next photo takes the place of the chosen one. */
  replacing: boolean
  canUndo: boolean
  canRedo: boolean
  kept: 'kept' | 'keeping' | 'failed'
  adding: boolean
  /** Every photo of the draft, the newest first. */
  photos: readonly string[]
  poster: string | null
  /** Raised when a picture arrived, so that what shows it is drawn again. */
  pictures: number
}
export interface Telling { say: (text: string) => void; tell: (title: string, undo?: () => void) => void }

const STEPS = 80
const KEEP_AFTER_MS = 500
const PICTURE_WIDTH = 324
const PICTURE_EVERY_MS = 5000

export class Editor {
  readonly facts: CardFacts
  readonly pictures: Pictures
  state: EditorState
  /** While the card is saved, and after: nothing is written to the device from here. */
  private paused = false
  pause(on: boolean) { this.paused = on }
  telling: Telling = { say() {}, tell() {} }
  tellThrough(telling: Telling) { this.telling = telling }
  private draft: Draft
  private history: Content[]
  private at = 0
  private readonly listeners = new Set<() => void>()
  private readonly watchers = new Set<() => void>()
  private timer: ReturnType<typeof setTimeout> | undefined
  private waiting = false
  private pictured = 0
  private ended = false
  private seenDesigns: string[] = []

  constructor(private readonly member: string, draft: Draft, pictures: Pictures, /** False for a saved card that was only opened. */ public changed: boolean) {
    this.draft = draft
    this.facts = draft.facts
    this.pictures = pictures
    // A card that was just begun is not on the device yet.
    this.waiting = changed
    const content: Content = { layout: draft.layout, spare: draft.spare ?? [], notes: draft.notes }
    this.history = [content]
    this.state = {
      ...content, selected: null, panel: null, writing: false, replacing: false, canUndo: false, canRedo: false, kept: changed ? 'keeping' : 'kept', adding: false,
      photos: draft.photos.filter((id) => id !== draft.poster), poster: draft.poster ?? null, pictures: 0,
    }
  }

  // ---- Telling others

  readonly subscribe = (listener: () => void) => { this.listeners.add(listener); return () => { this.listeners.delete(listener) } }
  readonly read = () => this.state
  /** Also hears of every step of a movement. */
  watch(watcher: () => void) { this.watchers.add(watcher); return () => { this.watchers.delete(watcher) } }
  set(change: Partial<EditorState>) {
    this.state = { ...this.state, ...change }
    for (const heard of [...this.watchers, ...this.listeners]) heard()
  }
  /** A step of a movement: shown at once, not yet part of Undo. */
  move(layout: CardLayout) {
    this.state = { ...this.state, layout }
    for (const heard of this.watchers) heard()
  }

  // ---- Changing the card

  get chosen(): Piece | undefined { return pieceOf(this.state.layout, this.state.selected) }
  view(layout = this.state.layout, hints = true): CardView { return { layout, facts: this.facts, photo: this.pictures.get, hints } }

  /** One finished change, together with what is chosen after it. */
  change(content: Partial<Content>, more: Partial<EditorState> = {}) {
    this.set({ ...content, ...more })
    this.commit()
  }
  edit(layout: CardLayout, more?: Partial<EditorState>) { this.change({ layout }, more) }
  replace(piece: Piece, more?: Partial<EditorState>) { this.edit(setPiece(this.state.layout, piece), more) }

  /** Makes what is shown a step that Undo can take back, when it differs from the last one. */
  commit() {
    const { layout, spare, notes } = this.state, last = this.history[this.at]
    if (last.layout === layout && last.spare === spare && last.notes === notes) return
    if (last.notes === notes && last.spare === spare && JSON.stringify(last.layout) === JSON.stringify(layout)) return
    this.history = [...this.history.slice(0, this.at + 1), { layout, spare, notes }].slice(-STEPS)
    this.at = this.history.length - 1
    this.touched()
  }
  private touched() {
    this.changed = true
    this.draft = { ...this.draft, change: this.draft.change + 1, updatedAt: new Date().toISOString() }
    this.set({ canUndo: this.at > 0, canRedo: this.at < this.history.length - 1, kept: this.state.kept === 'failed' ? 'failed' : 'keeping' })
    this.waiting = true
    clearTimeout(this.timer)
    this.timer = setTimeout(() => void this.keep(), KEEP_AFTER_MS)
    void this.pictures.show(photoIdsOf(this.state.layout)).then(() => { if (!this.ended) this.pictures.keepOnly(photoIdsOf(this.state.layout)) })
  }
  /** One step back (-1) or forward (1). */
  travel(by: 1 | -1) {
    this.endWriting()
    const content = this.history[this.at + by]
    if (!content) return
    this.at += by
    this.set({ ...content, selected: pieceOf(content.layout, this.state.selected) ? this.state.selected : null, replacing: false })
    this.touched()
    void this.showPictures()
    this.telling.say(by < 0 ? 'Undone' : 'Redone')
  }

  // ---- The draft on the device

  current(): Draft {
    const { layout, spare, notes, photos, poster } = this.state, card = { ...layout }
    if (poster && photoIdsOf(layout).includes(poster)) card.poster = poster
    else delete card.poster
    return { ...this.draft, layout: card, spare: [...spare], notes, photos: [...photos, ...(poster ? [poster] : [])], ...(poster && { poster }) }
  }
  /** Writes the draft now. False when the device did not take it. */
  async keep(withPicture = false): Promise<boolean> {
    clearTimeout(this.timer)
    if (this.ended || this.paused || (!this.waiting && !withPicture) || !this.changed) return true
    this.waiting = false
    try {
      if (withPicture || Date.now() - this.pictured > PICTURE_EVERY_MS) {
        this.pictured = Date.now()
        const file = await canvasFile(drawPicture(this.view(undefined, false), PICTURE_WIDTH), 'image/jpeg', 0.8)
        if (file) this.draft = { ...this.draft, picture: await file.arrayBuffer() }
      }
    } catch { /* the gallery shows a plain place instead */ }
    if (this.ended || this.paused) return true
    const kept = await keepDraft(this.member, this.current(), this.pictures.photos).catch(() => false)
    if (!kept) this.waiting = true
    if (!this.waiting || !kept) this.set({ kept: kept ? 'kept' : 'failed' })
    return kept
  }
  /** After an attempt to save: its draft may have other numbers for some photos. */
  adopt(draft: Draft) {
    for (const [index, id] of draft.photos.entries()) { const before = this.current().photos[index]; if (before && before !== id) this.pictures.rename(before, id) }
    this.draft = draft
    const content: Content = { layout: draft.layout, spare: draft.spare ?? [], notes: draft.notes }
    this.history[this.at] = content
    this.set({ ...content, photos: draft.photos.filter((id) => id !== draft.poster), poster: draft.poster ?? null })
    void this.showPictures()
  }
  /** Every piece can be moved from now on, also those the design placed. */
  loosen() {
    this.endWriting()
    this.edit({ ...this.state.layout, loose: true })
    this.telling.tell('Every piece can be moved now', () => this.travel(-1))
  }
  end() { this.ended = true; clearTimeout(this.timer); this.listeners.clear(); this.watchers.clear(); this.pictures.end() }

  // ---- What is chosen

  select(id: string | null) {
    if (this.state.selected === id) return
    this.endWriting()
    this.set({ selected: id, panel: null, replacing: false })
    const piece = this.chosen
    if (piece) this.telling.say(`${nameOf(piece)}, chosen`)
  }
  open(panel: Panel | null) { this.endWriting(); this.set({ panel: this.state.panel === panel ? null : panel, replacing: false }) }
  write(id: string) { this.endWriting(); this.set({ selected: id, writing: true, panel: 'write', replacing: false }) }
  /** The new words as they are typed. */
  type(words: string) {
    const piece = this.chosen
    if (piece?.kind === 'text') this.set({ layout: setPiece(this.state.layout, typed(piece, words)) })
  }
  endWriting() {
    if (!this.state.writing) return
    const piece = this.chosen as TextPiece | undefined, empty = piece && !piece.slot && !wordsIn(piece).trim()
    this.change({ layout: empty ? removePiece(this.state.layout, piece.id) : this.state.layout }, { writing: false, panel: this.state.panel === 'write' ? null : this.state.panel, ...(empty && { selected: null }) })
  }

  // ---- Photos

  async showPictures(ids: readonly string[] = photoIdsOf(this.state.layout)) {
    await this.pictures.show(ids)
    if (!this.ended) this.set({ pictures: this.state.pictures + 1 })
  }
  /** The photo goes into `place`, else into the chosen place, else into the first empty one, else onto the card by itself. */
  async usePhoto(id: string, place?: PhotoPiece, at?: { x: number; y: number }, alone = false) {
    const { layout, replacing } = this.state, chosen = this.chosen
    const into = place ?? (alone || at ? undefined : chosen?.kind === 'photo' && (replacing || !chosen.photo) ? chosen : emptyPlaces(layout)[0])
    if (!holdsMore(into?.photo ? setPiece(layout, { ...into, photo: null }) : layout, id)) { this.telling.tell(`A card holds ${LIMITS.photos} photos. Remove one first.`); return }
    await this.pictures.show([id])
    const size = this.pictures.sizeOf(id)
    if (this.ended || !size || !this.pictures.get(id)) { this.telling.tell('This photo could not be opened'); return }
    const spare = this.state.spare.filter((other) => other !== id)
    if (into) {
      const next = putPhoto(layout, into, id)
      this.change({ layout: next, spare }, { selected: replacing ? into.id : null, replacing: false, panel: !replacing && emptyPlaces(next).length ? 'photos' : null, pictures: this.state.pictures + 1 })
    } else {
      const piece = photoAt(id, size, at ?? freeSpot(layout))
      this.change({ layout: addPiece(layout, piece), spare }, { selected: piece.id, panel: null, pictures: this.state.pictures + 1 })
    }
    this.telling.say('Photo on the card')
  }
  async addFiles(files: readonly File[], place?: PhotoPiece) {
    if (!files.length) return
    this.set({ adding: true })
    const ids: string[] = [], before = this.state.kept
    const { problem } = await readPicked(files, (photo) => { const id = crypto.randomUUID(); this.pictures.add(id, photo); ids.push(id) })
    if (this.ended) return
    if (!ids.length) { this.set({ adding: false }); this.telling.tell(problem ?? 'These files could not be read as photos'); return }
    this.set({ photos: [...ids, ...this.state.photos] })
    // Kept before they are used: a device without room says so now, and the card stays as it was.
    this.changed = this.waiting = true
    if (!await this.keep() && before !== 'failed') {
      this.set({ photos: this.state.photos.filter((id) => !ids.includes(id)), adding: false })
      for (const id of ids) this.pictures.photos.delete(id)
      this.telling.tell('There is no room left on this device for these photos')
      return
    }
    const rest = [...ids], chosen = this.chosen, into = place ?? (chosen?.kind === 'photo' && (this.state.replacing || !chosen.photo) ? chosen : undefined)
    let { layout } = this.state
    if (into) layout = putPhoto(layout, pieceOf(layout, into.id) as PhotoPiece, rest.shift()!)
    const room = LIMITS.photos - photoIdsOf(layout).length, filled = fillPlaces(layout, rest.slice(0, Math.max(0, room))), left = [...filled.rest, ...rest.slice(Math.max(0, room))]
    await this.pictures.show(photoIdsOf(filled.layout))
    for (const id of left) await this.pictures.squareOf(id)
    if (this.ended) return
    this.change({ layout: filled.layout, spare: [...this.state.spare, ...left] }, { adding: false, replacing: false, panel: null, pictures: this.state.pictures + 1 })
    this.telling.tell(problem ?? (left.length ? `${left.length > 1 ? `${left.length} photos are` : 'One photo is'} kept under Photos` : ids.length > 1 ? `${ids.length} photos added` : 'Photo added'))
  }
  /** Reads the show's poster once, so that it can be offered. */
  async findPoster() {
    if (this.state.poster || !this.draft.posterUrl) return
    const photo = await readPoster(this.draft.posterUrl)
    if (!photo || this.ended || this.state.poster) return
    const id = crypto.randomUUID()
    this.pictures.add(id, photo)
    await this.pictures.squareOf(id)
    if (!this.ended) this.set({ poster: id, pictures: this.state.pictures + 1 })
  }

  // ---- Words, stickers, the show's own things

  addWords(style: number, at?: { x: number; y: number }) {
    const { font, size, look, run } = WORD_STYLES[style], piece = textAt('', font, size, at ?? { x: PAGE.w / 2, y: PAGE.h / 2 }, 640, { ...look, hint: 'Your words' }, run)
    this.set({ layout: addPiece(this.state.layout, piece) })
    this.write(piece.id)
  }
  private put(piece: Piece) {
    if (this.state.layout.pieces.length >= LIMITS.pieces) { this.telling.tell('There is no room for more on this card. Remove something first.'); return }
    this.edit(addPiece(this.state.layout, piece), { selected: piece.id, panel: null })
    this.telling.say(`${nameOf(piece)} on the card`)
  }
  addNote(index: number) {
    const { words, font, size, rot } = NOTES[index]
    this.put(textAt(words, font, size, freeSpot(this.state.layout), Math.ceil(widthOf(words, font) * size + 30), { color: 'accent', rot }))
  }
  addSticker(name: string, at?: { x: number; y: number }) { this.put(stickerAt(name, at ?? freeSpot(this.state.layout))) }
  addFact(what: 'name' | 'date' | 'venue' | 'artists') {
    const { facts } = this, at = freeSpot(this.state.layout)
    this.put(what === 'name' ? textAt(facts.showName, 'wide', 84, at, 820) : what === 'date' ? textAt(dayWords(facts.day).long, 'typed', 46, at)
      : what === 'venue' ? textAt([facts.venue, facts.city].filter(Boolean).join('\n'), 'clean', 44, at) : textAt(facts.artists.join('\n'), 'pen', 64, at, 520))
  }
  addStamp() {
    const { layout } = this.state, there = layout.pieces.find((piece) => piece.kind === 'stamp' && (!piece.unless || !layout.pieces.some((other) => other.kind === 'text' && other.slot === piece.unless && wordsIn(other).trim())))
    if (!there) { this.put(ownStamp(this.facts, layout)); return }
    this.set({ selected: there.id, panel: null })
    this.telling.tell('The stamp is on the card. Move, size or turn it.')
  }

  // ---- Designs and colours

  useDesign(id: string | null) {
    this.endWriting()
    const { layout, spare } = this.state, had = photoIdsOf(layout).length, next = redesign(layout, id, this.facts, spare)
    this.change({ layout: next.layout, spare: next.spare }, { selected: null })
    void this.showPictures()
    const left = next.spare.length
    if (left && had) this.telling.tell(`${left > 1 ? `${left} photos are` : 'One photo is'} kept under Photos`)
    else this.telling.say(`${designOf(id)?.name ?? 'Blank'}`)
  }
  /** Another design and colours that suit the number of photos. Everything on the card stays. */
  surprise(): string {
    this.endWriting()
    const { layout, spare } = this.state, pick = surprise(layout, photoIdsOf(layout).length + spare.length, this.seenDesigns), next = redesign(layout, pick.design, this.facts, spare)
    this.seenDesigns = pick.seen
    const poster = this.palette(this.state.poster), colors = poster && Math.random() < 0.2 && designOf(pick.design)?.paper !== 'floor' ? poster : pick.colors
    this.change({ layout: withColors(next.layout, colors, false), spare: next.spare }, { selected: null })
    void this.showPictures()
    this.telling.say(designOf(pick.design)!.name)
    return pick.design
  }
  private readonly palettes = new Map<string, Palette>()
  private palette(id: string | null | undefined): Palette | null {
    if (!id) return null
    const known = this.palettes.get(id), square = this.pictures.thumb(id)
    if (known || !square) return known ?? null
    const palette = paletteOf(square)
    this.palettes.set(id, palette)
    return palette
  }
  colorSets(): { name: string; short?: string; colors: Palette; own: boolean }[] {
    const { layout, poster } = this.state, designed = designOf(layout.design)?.palettes ?? DESIGNS.slice(0, 6).map(({ palettes }) => palettes[0])
    const fromPoster = this.palette(poster), fromPhoto = this.palette(photoIdsOf(layout).find((id) => id !== poster))
    return [
      ...designed.map((colors, index) => ({ name: `Set ${index + 1}`, colors, own: false })),
      ...(fromPoster ? [{ name: 'From the poster', short: 'Poster', colors: fromPoster, own: true }] : []),
      ...(fromPhoto ? [{ name: 'From your photo', short: 'Photo', colors: fromPhoto, own: true }] : []),
    ]
  }

  // ---- The chosen piece

  remove() {
    const piece = this.chosen
    if (!piece) return
    this.edit(removePiece(this.state.layout, piece.id), { selected: null, panel: null, writing: false })
    this.telling.tell('Removed', () => this.travel(-1))
  }
  /** Puts the words that are too long for their place on the back. */
  toBack() {
    const piece = this.chosen
    if (piece?.kind !== 'text') return
    const words = wordsIn(piece).trim(), before = this.state.notes.trim(), notes = before ? `${before}\n\n${words}` : words
    if (notes.length > LIMITS.notes) { this.telling.tell('The back of the card is full'); return }
    this.change({ layout: removePiece(this.state.layout, piece.id), notes }, { writing: false, panel: null, selected: null })
    this.telling.tell('Your words are on the back', () => this.travel(-1))
  }
  isPlaced = (piece: Piece) => isPlaced(piece, this.state.layout)
}
