'use client'

import { useEffect, useLayoutEffect, useRef } from 'react'
import {
  BringToFront, CaseSensitive, Check, Contrast, Copy, Ellipsis, Frame, Image as Photo, ImagePlus, Lock, LockOpen, Palette, Pencil, Replace, RotateCw, SendToBack, Shuffle, Sticker, Trash2, Type, X, type LucideIcon,
} from 'lucide-react'
import { Button, IconButton } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Textarea } from '@/components/ui/input'
import { LIMITS, wordsIn, type Piece, type TextPiece } from '@/lib/journal/document'
import { DESIGNS } from '@/lib/journal/draw/designs'
import { MARKS } from '@/lib/journal/draw/marks'
import { FACES, fontOf } from '@/lib/journal/draw/type'
import { dressed, duplicate, isOnPaper, recolored, restack } from '@/lib/journal/edit'
import { COLORS, swatch, useTools } from './context'
import { AdjustPanel, ColorPanel, ColorsPanel, DesignPicture, DesignsPanel, FramePanel, LooksRow, PANEL_TITLES, PanelBody, PhotosPanel, StickersPanel, StylePanel, WordsPanel, WritePanel } from './Panels'
import type { Editor, Panel } from './session'

// The tools around the card: on a phone a row of tools, a row of quick choices and a sheet, from 1100 px a column on each side.

const TABS: readonly [Panel, LucideIcon][] = [['photos', Photo], ['words', Type], ['stickers', Sticker], ['colors', Palette]]

function Tool({ icon: Icon, children, on, bad, ...props }: { icon: LucideIcon; children: string; on?: boolean; bad?: boolean } & Omit<React.ComponentProps<typeof Button>, 'children'>) {
  return <Button variant="ghost" className="je-tool" data-bad={bad || undefined} aria-pressed={on} {...props}><Icon aria-hidden="true" /><span>{children}</span></Button>
}

/** What can be done with the chosen piece, the same on both layouts. */
function useActions() {
  const { editor, state, pick, wide } = useTools(), piece = editor.chosen
  if (!piece) return null
  const placed = editor.isPlaced(piece), { layout } = state
  return {
    piece, placed,
    replace: () => { if (piece.kind !== 'photo') return; editor.set({ replacing: Boolean(piece.photo), panel: 'photos' }); if (wide) pick() },
    letters: () => { const text = piece.kind === 'photo' ? layout.pieces.find((other): other is TextPiece => other.kind === 'text' && other.slot === piece.mask) : undefined; if (text) editor.write(text.id) },
    copy: () => { const copy = duplicate(layout, piece.id); if (copy) editor.edit(copy.layout, { selected: copy.id }) },
    up: () => editor.edit(restack(layout, piece.id, 1)), down: () => editor.edit(restack(layout, piece.id, -1)),
    straighten: () => editor.replace({ ...piece, rot: 0 }),
    lock: () => editor.replace({ ...piece, locked: piece.locked ? undefined : true }),
  }
}

export function Dock() {
  const { editor, state } = useTools(), actions = useActions(), { panel } = state, toggle = (name: Panel) => ({ on: panel === name, onClick: () => editor.open(name) })
  if (!actions) return <nav className="je-dock" aria-label="Tools">{TABS.map(([name, icon]) => <Tool key={name} icon={icon} {...toggle(name)}>{PANEL_TITLES[name].split(' ')[0]}</Tool>)}</nav>
  const { piece, placed } = actions
  return (
    <nav className="je-dock" aria-label="Tools for the chosen piece">
      <Tool icon={Check} onClick={() => editor.select(null)}>OK</Tool>
      {piece.locked ? <Tool icon={LockOpen} onClick={actions.lock}>Unlock</Tool> : (
        <>
          {piece.kind === 'photo' && (
            <>
              <Tool icon={piece.photo ? Replace : ImagePlus} onClick={actions.replace}>{piece.photo ? 'Replace' : 'Add photo'}</Tool>
              {piece.mask ? <Tool icon={Pencil} onClick={actions.letters}>Letters</Tool> : <Tool icon={Frame} {...toggle('frame')}>Frame</Tool>}
              {piece.photo && <Tool icon={Contrast} {...toggle('look')}>Adjust</Tool>}
            </>
          )}
          {piece.kind === 'text' && (
            <>
              <Tool icon={Pencil} on={state.writing} onClick={() => (state.writing ? editor.endWriting() : editor.write(piece.id))}>Write</Tool>
              <Tool icon={CaseSensitive} {...toggle('style')}>Style</Tool>
              <Tool icon={Palette} {...toggle('color')}>Color</Tool>
            </>
          )}
          {(piece.kind !== 'photo' || piece.photo) && <Tool icon={Trash2} bad onClick={() => editor.remove()}>Remove</Tool>}
          {!placed && (
            <DropdownMenu>
              <DropdownMenuTrigger asChild><Tool icon={Ellipsis}>More</Tool></DropdownMenuTrigger>
              <DropdownMenuContent align="end" side="top">
                <DropdownMenuItem onSelect={actions.copy}><Copy />Copy</DropdownMenuItem>
                <DropdownMenuItem onSelect={actions.up}><BringToFront />Bring forward</DropdownMenuItem>
                <DropdownMenuItem onSelect={actions.down}><SendToBack />Send back</DropdownMenuItem>
                <DropdownMenuItem onSelect={actions.straighten}><RotateCw />Straighten</DropdownMenuItem>
                <DropdownMenuItem onSelect={actions.lock}><Lock />Lock in place</DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          )}
        </>
      )}
    </nav>
  )
}

/** The row under the card. Nothing chosen: other designs with the member's own photos and words. A piece chosen: its most useful choices. */
export function Strip() {
  const { editor, state, surprise } = useTools(), piece = editor.chosen, row = useRef<HTMLElement>(null), { layout } = state, places = useRef(0)
  const kind = piece ? piece.id : 'designs'
  useLayoutEffect(() => {
    // The designs are found where they were left; the choices for a piece begin at the start.
    const here = row.current
    if (!here) return
    here.scrollLeft = kind === 'designs' ? places.current : 0
    return () => { if (kind === 'designs') places.current = here.scrollLeft }
  }, [kind])
  useEffect(() => { if (kind === 'designs') row.current?.querySelector<HTMLElement>('[aria-pressed="true"]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' }) }, [kind, layout.design])
  if (state.panel || state.writing) return null
  if (!piece) return (
    <section ref={row} className="je-strip" data-of="designs" aria-label="Designs">
      <button type="button" className="je-mix" onClick={surprise}><Shuffle aria-hidden="true" /><span>Surprise me</span></button>
      {DESIGNS.map(({ id, name }) => <button key={id} type="button" aria-pressed={layout.design === id} onClick={() => editor.useDesign(id)}><DesignPicture id={id} width={152} /><span>{name}</span></button>)}
      <button type="button" aria-pressed={layout.design === null} onClick={() => editor.useDesign(null)}><i className="je-blank" aria-hidden="true" /><span>Blank</span></button>
    </section>
  )
  const choices = piece.locked ? null : quickChoices(piece, editor)
  return choices && <section ref={row} className="je-strip" data-of={piece.kind} aria-label="Quick choices">{choices === 'looks' ? <LooksRow /> : choices}</section>
}

function quickChoices(piece: Piece, editor: Editor) {
  const { layout } = editor.state
  if (piece.kind === 'photo') return 'looks'
  if (piece.kind === 'text') {
    const words = wordsIn(piece), sample = (words.trim() || 'Abc').split(/\s+/)[0].slice(0, 9)
    return FACES.map(({ id, name }) => (
      <button key={id} type="button" className="je-font" aria-pressed={piece.font === id} aria-label={name} onClick={() => editor.replace(dressed(piece, 'font', 0, words.length, id))}><b style={{ font: fontOf(id, 25) }}>{sample}</b><span>{name}</span></button>
    ))
  }
  if (piece.kind === 'stamp') {
    const on = isOnPaper(piece, layout)
    return <Button variant="outline" aria-pressed={on} onClick={() => editor.replace({ ...piece, ground: on ? undefined : 'always' })}>{on ? 'Take the paper away' : 'Put it on paper'}</Button>
  }
  if (piece.kind === 'mark' && MARKS[piece.name]?.color) return COLORS.map(({ id, name }) => (
    <button key={id} type="button" className="je-dot" aria-label={name} aria-pressed={(piece.color ?? 'ink') === id} style={swatch(layout, id)} onClick={() => editor.replace(recolored(piece, id))} />
  ))
  return null
}

/** The open tool, above the row of tools. */
export function Sheet() {
  const { editor, state } = useTools(), { panel } = state, place = useRef<HTMLElement>(null)
  useEffect(() => { place.current?.scrollTo(0, 0) }, [panel])
  if (!panel) return null
  const writing = panel === 'write'
  return (
    <section ref={place} className="je-sheet" aria-label={PANEL_TITLES[panel]} data-panel={panel}>
      <header><h2>{PANEL_TITLES[panel]}</h2><IconButton label={writing ? 'Finish writing' : 'Close'} onClick={() => (writing ? editor.endWriting() : editor.open(null))}>{writing ? <Check /> : <X />}</IconButton></header>
      <PanelBody panel={panel} />
    </section>
  )
}

// ---- From 1100 px

export function LeftSide() {
  return <aside className="je-side" data-side="left" aria-label="Add"><h2>Photos</h2><PhotosPanel /><h2>Words</h2><WordsPanel /><h2>Stickers</h2><StickersPanel /></aside>
}

export function RightSide() {
  const { editor, state, surprise } = useTools(), actions = useActions(), place = useRef<HTMLElement>(null), id = actions?.piece.id
  useEffect(() => { place.current?.scrollTo(0, 0) }, [id])
  if (!actions) return (
    <aside ref={place} className="je-side" data-side="right" aria-label="The card">
      <Button variant="secondary" className="w-full" onClick={surprise}><Shuffle aria-hidden="true" />Surprise me</Button>
      <h2>Design</h2><DesignsPanel />
      <h2>Colors</h2><ColorsPanel />
      <h2 id="je-back">On the back</h2>
      <Textarea aria-labelledby="je-back" className="min-h-40" maxLength={LIMITS.notes} placeholder="Longer thoughts, only for you" value={state.notes} onChange={(event) => editor.set({ notes: event.target.value })} onBlur={() => editor.commit()} />
    </aside>
  )
  const { piece, placed } = actions, name = piece.kind === 'photo' ? 'Photo' : piece.kind === 'text' ? 'Words' : piece.kind === 'mark' ? MARKS[piece.name]?.name ?? 'Sticker' : 'Passport stamp'
  const quick = piece.locked || piece.kind === 'text' || (piece.kind === 'mark') ? null : quickChoices(piece, editor)
  return (
    <aside ref={place} className="je-side" data-side="right" aria-label="The chosen piece">
      <h2>{name}</h2>
      <div className="je-acts">
        {!piece.locked && piece.kind === 'photo' && <Tool icon={piece.photo ? Replace : ImagePlus} onClick={actions.replace}>{piece.photo ? 'Replace' : 'Add photo'}</Tool>}
        {!piece.locked && piece.kind === 'photo' && piece.mask && <Tool icon={Pencil} onClick={actions.letters}>Letters</Tool>}
        {!piece.locked && piece.kind === 'text' && <Tool icon={Pencil} on={state.writing} onClick={() => (state.writing ? editor.endWriting() : editor.write(piece.id))}>Write</Tool>}
        {!piece.locked && (piece.kind !== 'photo' || piece.photo) && <Tool icon={Trash2} bad onClick={() => editor.remove()}>Remove</Tool>}
        {!placed && <><Tool icon={Copy} onClick={actions.copy}>Copy</Tool><Tool icon={BringToFront} onClick={actions.up}>Forward</Tool><Tool icon={SendToBack} onClick={actions.down}>Back</Tool><Tool icon={piece.locked ? LockOpen : Lock} onClick={actions.lock}>{piece.locked ? 'Unlock' : 'Lock'}</Tool></>}
      </div>
      {state.writing && <WritePanel />}
      {!piece.locked && (
        <>
          {quick && (quick === 'looks' ? <><h3>Look</h3><div className="je-looks"><LooksRow /></div></> : <div className="je-row">{quick}</div>)}
          {piece.kind === 'photo' && !piece.mask && <FramePanel />}
          {piece.kind === 'photo' && piece.photo && <><h3>Adjust</h3><AdjustPanel /></>}
          {piece.kind === 'text' && <><h3>Style</h3><StylePanel /></>}
          {(piece.kind === 'text' || (piece.kind === 'mark' && MARKS[piece.name]?.color)) && <><h3>Color</h3><ColorPanel /></>}
        </>
      )}
    </aside>
  )
}
