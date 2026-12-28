'use client'

import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Bold, Check, Highlighter, ImagePlus, Italic, TextAlignCenter, TextAlignEnd, TextAlignStart } from 'lucide-react'
import { Alert } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { FilterChip } from '@/components/ui/chip'
import { Textarea } from '@/components/ui/input'
import { Painted } from '@/components/journal/Painted'
import { photoIdsOf, wordsIn, type CardLayout, type PhotoPiece } from '@/lib/journal/document'
import { box } from '@/lib/journal/draw/canvas'
import { colorsOf, drawCard } from '@/lib/journal/draw/card'
import { isDark } from '@/lib/journal/draw/color'
import { DESIGNS, designOf, MOODS, redesign, type Mood } from '@/lib/journal/draw/designs'
import { MARKS, NOTES, type MarkGroup } from '@/lib/journal/draw/marks'
import { drawPaper, PAPERS } from '@/lib/journal/draw/paper'
import { drawPhoto, FRAMES, PHOTO_LOOKS, SHAPES } from '@/lib/journal/draw/photo'
import { stampPicture } from '@/lib/journal/draw/stamp'
import { FACES, fontOf } from '@/lib/journal/draw/type'
import { dressed, framed, hasLook, isTooLong, letterSize, paperColor, recolored, resized, restyled, shaped, withColors, WORD_STYLES, type RunKey } from '@/lib/journal/edit'
import { COLORS, isAll, swatch, useTools } from './context'
import type { Panel } from './session'

export const PANEL_TITLES: Record<Panel, string> = { photos: 'Photos', words: 'Words', stickers: 'Stickers', colors: 'Colors and paper', look: 'Adjust', frame: 'Frame', style: 'Style', color: 'Color', write: 'Write' }

const Group = ({ title, children }: { title: string; children: ReactNode }) => <div className="je-group"><h3>{title}</h3>{children}</div>
const Row = ({ label, wrap, children }: { label: string; wrap?: boolean; children: ReactNode }) => <div role="group" aria-label={label} className="je-row" data-wrap={wrap || undefined}>{children}</div>
const Choice = (props: React.ComponentProps<typeof FilterChip>) => <FilterChip {...props} className="je-choice" />

export function PanelBody({ panel }: { panel: Panel }) {
  switch (panel) {
    case 'photos': return <PhotosPanel />
    case 'words': return <WordsPanel />
    case 'stickers': return <StickersPanel />
    case 'colors': return <ColorsPanel />
    case 'look': return <AdjustPanel />
    case 'frame': return <FramePanel />
    case 'style': return <StylePanel />
    case 'color': return <ColorPanel />
    case 'write': return <WritePanel />
  }
}

// ---- What can be put on the card

export function PhotosPanel() {
  const { editor, state, pick, full } = useTools(), { photos, poster, adding, replacing, layout } = state, used = photoIdsOf(layout)
  const ids = [...photos, ...(poster ? [poster] : [])]
  // Small squares of photos that were kept from an earlier time are made one after the other.
  useEffect(() => { let left = false; void (async () => { for (const id of photos) { if (left) return; if (!editor.pictures.thumb(id)) { await editor.pictures.squareOf(id); if (!left) editor.set({ pictures: editor.state.pictures + 1 }) } } })(); return () => { left = true } }, [editor, photos])
  return (
    <>
      {full && <Alert tone="warning">{full === 'member' ? 'Your Journal is full. Words and layout can still be saved. Remove a photo to add another.' : 'New photos cannot be saved at the moment. Words and layout can.'}</Alert>}
      <Button variant="secondary" className="w-full" onClick={pick} loading={adding}>{!adding && <ImagePlus aria-hidden="true" />}{adding ? 'Adding photos' : replacing ? 'Choose another photo' : 'Add photos'}</Button>
      {ids.length > 0 && (
        <div className="je-photos">
          {ids.map((id, index) => {
            const on = used.includes(id), name = id === poster ? 'Poster' : `Photo ${index + 1}`
            return (
              <button key={id} type="button" data-pull="photo" data-value={id} aria-label={`${name}${on ? ', on the card' : ''}`} onClick={() => void editor.usePhoto(id)}>
                <Painted width={220} height={220} of={`${id}${Boolean(editor.pictures.thumb(id))}`} paint={(x) => { const square = editor.pictures.thumb(id); if (square) x.drawImage(square, 0, 0) }} />
                {on && <i aria-hidden="true"><Check /></i>}
              </button>
            )
          })}
        </div>
      )}
      {photos.some((id) => !used.includes(id)) && <p className="je-note">Photos with a check are on the card. Done keeps those and lets the others go.</p>}
    </>
  )
}

export function WordsPanel() {
  const { editor } = useTools()
  return (
    <>
      <Group title="From this show">
        <Row label="From this show" wrap>
          {([['name', 'Name'], ['date', 'Date'], ['venue', 'Venue'], ['artists', 'Artists seen']] as const).map(([what, name]) => (
            (what !== 'artists' || editor.facts.artists.length > 0) && <Button key={what} variant="secondary" onClick={() => editor.addFact(what)}>{name}</Button>
          ))}
        </Row>
      </Group>
      <Group title="Your words">
        <div className="je-styles">
          {WORD_STYLES.map(({ name, font, look, run }, index) => (
            <button key={name} type="button" data-pull="words" data-value={index} onClick={() => editor.addWords(index)}>
              <span style={{ font: fontOf(font, 22, false, run?.i) }} data-label={look?.fx === 'label' || undefined}>{look?.caps ? name.toUpperCase() : name}</span>
            </button>
          ))}
        </div>
      </Group>
    </>
  )
}

const GROUPS: MarkGroup[] = ['Keepsakes', 'Pen', 'Tape and paper', 'Light']
export function StickersPanel() {
  const { editor, state } = useTools(), { facts } = editor, { poster } = state
  const marks = (group: MarkGroup) => (
    <Group key={group} title={group}>
      <div className="je-marks">
        {Object.entries(MARKS).filter(([, mark]) => mark.group === group).map(([id, mark]) => {
          const long = mark.w / mark.h > 2, width = long ? 344 : 168
          return (
            <button key={id} type="button" data-pull="mark" data-value={id} data-long={long || undefined} aria-label={mark.name} onClick={() => editor.addSticker(id)}>
              <Painted width={width} height={168} of={`${id}|${facts.day}`} paint={(x) => {
                const k = Math.min((width - 28) / mark.w, 140 / mark.h) * (id === 'dust' ? 2 : 1)
                if (mark.blend === 'screen') box(x, '#17151c', 0, 0, width, 168)
                x.translate(width / 2 - (mark.w * k) / 2, 84 - (mark.h * k) / 2)
                x.scale(k, k)
                mark.paint(x, mark.w, mark.h, mark.color ?? '#000000', facts)
              }} />
            </button>
          )
        })}
      </div>
    </Group>
  )
  return (
    <>
      <Group title="From this show">
        <div className="je-marks">
          <button type="button" data-named="" onClick={() => editor.addStamp()}>
            <Painted width={192} height={192} of="stamp" paint={(x) => { box(x, '#f4efe3', 0, 0, 192, 192); const stamp = stampPicture(facts, 1); if (stamp) x.drawImage(stamp, 0, 0, 192, 192) }} />
            <span>Passport stamp</span>
          </button>
          {poster && (
            <button type="button" data-named="" onClick={() => void editor.usePhoto(poster, undefined, undefined, true)}>
              <Painted width={192} height={192} of={poster} paint={(x) => { const square = editor.pictures.thumb(poster); if (square) x.drawImage(square, 0, 0, 192, 192) }} />
              <span>Poster</span>
            </button>
          )}
        </div>
      </Group>
      {marks(GROUPS[0])}
      <Group title="By hand">
        <div className="je-notes">{NOTES.map(({ words, font }, index) => <button key={words} type="button" style={{ font: fontOf(font, 25) }} onClick={() => editor.addNote(index)}>{words}</button>)}</div>
      </Group>
      {GROUPS.slice(1).map(marks)}
    </>
  )
}

// ---- The whole card

/** A card in another design with the photos and words of this one, in small. */
export function DesignPicture({ id, width }: { id: string; width: number }) {
  const { editor, state } = useTools(), { layout, spare } = state, own = layout.design === id
  return (
    <Painted width={width} height={width * 1.25} of={designKey(layout, spare, state.pictures) + id + (own ? layout.colors.join() : '')} paint={(x) => {
      const next = redesign(layout, id, editor.facts, spare).layout
      x.scale(width / 1080, width / 1080)
      drawCard(x, editor.view(own ? { ...next, colors: layout.colors } : next))
    }} />
  )
}
/** Changes when another design would look different: other photos, other words, other pieces of the member's own. */
const designKey = (layout: CardLayout, spare: readonly string[], pictures: number) => JSON.stringify([
  photoIdsOf(layout), spare, pictures, layout.words, layout.ownColors && layout.colors, layout.pieces.filter((piece) => !piece.of).length,
  layout.pieces.map((piece) => (piece.kind === 'text' && piece.slot && (piece.touched || piece.hint !== undefined) ? wordsIn(piece) : '')).join('|'),
])

export function DesignsPanel() {
  const { editor, state } = useTools(), [mood, setMood] = useState<Mood | null>(null)
  return (
    <>
      <Row label="Kind of design">
        <Choice selected={mood === null} onClick={() => setMood(null)}>All</Choice>
        {MOODS.map(({ id, name }) => <Choice key={id} selected={mood === id} onClick={() => setMood(id)}>{name}</Choice>)}
      </Row>
      <div className="je-designs">
        {DESIGNS.filter((design) => !mood || design.mood === mood).map(({ id, name }) => (
          <button key={id} type="button" aria-pressed={state.layout.design === id} onClick={() => editor.useDesign(id)}><DesignPicture id={id} width={176} /><span>{name}</span></button>
        ))}
        <button type="button" aria-pressed={state.layout.design === null} onClick={() => editor.useDesign(null)}><i className="je-blank" aria-hidden="true" /><span>Blank</span></button>
      </div>
    </>
  )
}

export function ColorsPanel() {
  const { editor, state } = useTools(), { layout } = state, paper = layout.paper ?? designOf(layout.design)?.paper ?? 'plain', [first] = photoIdsOf(layout)
  const papers = (textured: boolean) => (
    <Row label={textured ? 'Textured paper' : 'Clean paper'}>
      {PAPERS.filter((kind) => ('textured' in kind) === textured).map(({ id, name }) => (
        <button key={id} type="button" className="je-paper" aria-pressed={paper === id} onClick={() => editor.edit({ ...layout, paper: id })}>
          <Painted width={128} height={96} of={`${id}${layout.colors}${id === 'photo' ? `${first}${state.pictures}` : ''}`} paint={(x) => { x.scale(0.3, 0.3); drawPaper(x, id, layout.colors, first ? editor.pictures.get(first) : state.poster ? editor.pictures.thumb(state.poster) : null) }} />
          <span>{name}</span>
        </button>
      ))}
    </Row>
  )
  return (
    <>
      <Row label="Colors">
        {editor.colorSets().map(({ name, short, colors, own }) => (
          <button key={name} type="button" className="je-paper" aria-label={name} aria-pressed={colors.join() === layout.colors.join()} onClick={() => editor.edit(withColors(layout, colors, own))}>
            <i style={{ background: `linear-gradient(115deg,${colors[0]} 50%,${colors[1]} 50% 76%,${colors[2]} 76%)` }} />{short && <span>{short}</span>}
          </button>
        ))}
      </Row>
      <Group title="Clean">{papers(false)}</Group>
      <Group title="Textured">{papers(true)}</Group>
    </>
  )
}

// ---- The chosen photo

export function LooksRow() {
  const { editor, state } = useTools(), piece = editor.chosen as PhotoPiece, colors = state.layout.colors
  return PHOTO_LOOKS.map(({ id, name }) => (
    <button key={id} type="button" aria-pressed={(piece.look ?? 'none') === id} onClick={() => editor.replace({ ...piece, look: id })}>
      <Painted width={160} height={160} of={`${id}${piece.photo}${colors}${state.pictures}`} paint={(x) => {
        x.scale(0.4, 0.4)
        drawPhoto(x, { ...piece, mask: undefined, w: 400, h: 400, look: id, frame: 'none', shape: 'rect', rot: 0, pitch: 11 }, colorsOf(state.layout), piece.photo ? editor.pictures.get(piece.photo) : null, { layout: state.layout })
      }} />
      <span>{name}</span>
    </button>
  ))
}

function Slide({ label, min, max, step, value, onSlide }: { label: string; min: number; max: number; step: number; value: number; onSlide: (value: number) => void }) {
  const { editor } = useTools()
  return <label className="je-slide"><span>{label}</span><input type="range" min={min} max={max} step={step} value={value} onChange={(event) => onSlide(Number(event.target.value))} onPointerUp={() => editor.commit()} onKeyUp={() => editor.commit()} onBlur={() => editor.commit()} /></label>
}

export function AdjustPanel() {
  const { editor, state } = useTools(), piece = editor.chosen
  if (piece?.kind !== 'photo' || !piece.photo) return null
  const slide = (change: Partial<PhotoPiece>) => editor.set({ layout: { ...state.layout, pieces: state.layout.pieces.map((other) => (other.id === piece.id ? { ...piece, ...change } : other)) } })
  return (
    <>
      <Slide label="Zoom" min={1} max={5} step={0.01} value={piece.zoom} onSlide={(zoom) => slide({ zoom })} />
      <Slide label="Across" min={0} max={1} step={0.01} value={piece.px} onSlide={(px) => slide({ px })} />
      <Slide label="Up and down" min={0} max={1} step={0.01} value={piece.py} onSlide={(py) => slide({ py })} />
    </>
  )
}

export function FramePanel() {
  const { editor } = useTools(), piece = editor.chosen
  if (piece?.kind !== 'photo') return null
  return (
    <>
      <Row label="Frame" wrap>{FRAMES.map(({ id, name }) => <Choice key={id} selected={(piece.frame ?? 'none') === id} onClick={() => editor.replace(framed(piece, id))}>{name}</Choice>)}</Row>
      <Group title="Shape"><Row label="Shape" wrap>{SHAPES.map(({ id, name }) => <Choice key={id} selected={(piece.shape ?? 'rect') === id} onClick={() => editor.replace(shaped(piece, id))}>{name}</Choice>)}</Row></Group>
    </>
  )
}

// ---- The chosen words

const ALIGN = [['left', 'Left', TextAlignStart], ['center', 'Middle', TextAlignCenter], ['right', 'Right', TextAlignEnd]] as const
const EFFECTS = [[undefined, 'Plain'], ['paper', 'On paper'], ['label', 'Label tape'], ['shadow', 'Shadow']] as const
export function StylePanel() {
  const { editor, state, wide } = useTools(), piece = editor.chosen
  if (piece?.kind !== 'text') return null
  const all = wordsIn(piece).length, dress = (key: 'b' | 'i') => editor.replace(dressed(piece, key, 0, all))
  return (
    <>
      {wide && <Row label="Font" wrap>{FACES.map(({ id, name }) => <Choice key={id} selected={piece.font === id} onClick={() => editor.replace(dressed(piece, 'font', 0, all, id))}><span style={{ font: fontOf(id, 17) }}>{name}</span></Choice>)}</Row>}
      <Row label="Letters">
        {ALIGN.map(([align, name, Icon]) => <Choice key={align} aria-label={name} selected={(piece.align ?? 'left') === align} onClick={() => editor.replace(restyled(piece, { align }))}><Icon aria-hidden="true" /></Choice>)}
        <Choice aria-label="Bold" selected={isAll(piece, 'b')} onClick={() => dress('b')}><Bold aria-hidden="true" /></Choice>
        <Choice aria-label="Italic" selected={isAll(piece, 'i')} onClick={() => dress('i')}><Italic aria-hidden="true" /></Choice>
        <Choice aria-label="Capitals" selected={Boolean(piece.caps)} onClick={() => editor.replace(restyled(piece, { caps: piece.caps ? undefined : true }))}>AA</Choice>
      </Row>
      <Slide label="Size" min={18} max={360} step={1} value={Math.round(letterSize(piece))} onSlide={(size) => editor.set({ layout: { ...state.layout, pieces: state.layout.pieces.map((other) => (other.id === piece.id ? resized(piece, size) : other)) } })} />
      <Row label="Effect">{EFFECTS.map(([fx, name]) => <Choice key={name} selected={piece.fx === fx} onClick={() => editor.replace(restyled(piece, { fx }))}>{name}</Choice>)}</Row>
    </>
  )
}

export function ColorPanel() {
  const { editor, state } = useTools(), piece = editor.chosen, { layout } = state
  if (piece?.kind !== 'text' && piece?.kind !== 'mark') return null
  const now = piece.color ?? 'ink'
  return (
    <div className="je-colors" role="group" aria-label="Color">
      {COLORS.map(({ id, name }) => <button key={id} type="button" aria-label={name} aria-pressed={now === id} style={swatch(layout, id)} onClick={() => editor.replace(recolored(piece, id))} />)}
      <label><span className="sr-only">Any color</span><input type="color" value={colorsOf(layout)(now).slice(0, 7)} onChange={(event) => editor.set({ layout: { ...layout, pieces: layout.pieces.map((other) => (other.id === piece.id ? recolored(piece, event.target.value) : other)) } })} onBlur={() => editor.commit()} /></label>
    </div>
  )
}

/** An ordinary field above the keyboard; the card shows the result. Marked words can look different from the others. */
export function WritePanel() {
  const { editor, state } = useTools(), piece = editor.chosen, field = useRef<HTMLTextAreaElement>(null), timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  const id = piece?.id, [marked, setMarked] = useState<[number, number]>([0, 0])
  useEffect(() => {
    const here = field.current
    if (!here) return
    here.focus({ preventScroll: true })
    here.setSelectionRange(here.value.length, here.value.length)
    const follow = () => setMarked([here.selectionStart, here.selectionEnd])
    document.addEventListener('selectionchange', follow)
    return () => { document.removeEventListener('selectionchange', follow); clearTimeout(timer.current) }
  }, [id])
  if (piece?.kind !== 'text') return null
  // Nothing marked: all of it.
  const words = wordsIn(piece), [from, to] = marked[0] === marked[1] ? [0, words.length] : marked, tooLong = isTooLong(piece)
  const has = (key: RunKey, value?: string) => hasLook(piece, key, from, to, value)
  const look = (key: RunKey, value?: string) => {
    const here = field.current!, at: [number, number] = [here.selectionStart, here.selectionEnd]
    editor.replace(dressed(piece, key, from, to, value))
    requestAnimationFrame(() => { here.focus({ preventScroll: true }); here.setSelectionRange(...at) })
  }
  return (
    <>
      <Textarea ref={field} id="jc-words" key={piece.id} rows={letterSize(piece) > 60 ? 2 : 4} maxLength={4000} value={words} placeholder={piece.hint ?? 'Your words'} aria-label="Your words" aria-describedby={tooLong ? 'jc-too-long' : undefined} spellCheck
        onChange={(event) => { editor.type(event.target.value); clearTimeout(timer.current); timer.current = setTimeout(() => editor.commit(), 500) }} />
      <div aria-live="polite">{tooLong && <p className="je-note" id="jc-too-long">Too long for this place, the end is cut off. <Button variant="outline" size="sm" onClick={() => editor.toBack()}>Put it on the back</Button></p>}</div>
      {/* The field keeps the keyboard and what is marked in it. */}
      <div onPointerDown={(event) => { if (event.pointerType === 'mouse') event.preventDefault() }}>
        <Row label="Look of the marked words">
          <Choice aria-label="Bold" selected={has('b')} onClick={() => look('b')}><Bold aria-hidden="true" /></Choice>
          <Choice aria-label="Italic" selected={has('i')} onClick={() => look('i')}><Italic aria-hidden="true" /></Choice>
          <Choice aria-label="Highlight" selected={has('hl')} onClick={() => look('hl', isDark(paperColor(state.layout)) ? 'accent' : '#f6dc6a')}><Highlighter aria-hidden="true" /></Choice>
          <i className="je-line" aria-hidden="true" />
          {FACES.map(({ id: font, name }) => <Choice key={font} selected={has('font', font)} onClick={() => look('font', font)}><span style={{ font: fontOf(font, 17) }}>{name}</span></Choice>)}
        </Row>
      </div>
    </>
  )
}
