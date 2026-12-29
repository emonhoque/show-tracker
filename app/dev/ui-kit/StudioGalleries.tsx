'use client'

import { useState, type ReactNode } from 'react'
import { RailSteps, useRail } from '@/components/journal/Rail'
import { PosterPicture, TicketPicture } from '@/components/studio/Drawn'
import { ChipGroup, FilterChip } from '@/components/ui/chip'
import { Dialog, DialogBody, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { SegmentedControl } from '@/components/ui/segmented-control'
import { POSTERS } from '@/lib/studio/draw/posters'
import { LOOKS } from '@/lib/studio/draw/stub'
import { addAct, labelAct, newFestival, playWith, POSTER_COLORS, POSTER_DESIGNS, type FestivalDocument, type PosterDesign } from '@/lib/studio/festival'
import { STUB_COLORS, STUB_DESIGNS, STUB_FORMAT, type StubFacts } from '@/lib/studio/stub'
import { LONG, sampleFestival, SHORT, withSets } from './StudioSheet'

// All ticket and poster designs to look through, in all their colors and with little and much on them, before they are decided on. Only what is in sight is drawn.

const COLOR_NAMES = ['First', 'Second', 'Third', 'Fourth']
interface Shown { key: string; says: string; picture: ReactNode }

/** One design: its name, what was decided about it, and a row of it. */
function Designs({ name, note, side, shown }: { name: string; note: string; side: string; shown: Shown[] }) {
  const { hold, ...rail } = useRail(`${side}${shown.length}`), [large, setLarge] = useState<Shown | null>(null)
  return (
    <section aria-label={name}>
      <div><h2>{name}<small>{note}</small></h2><RailSteps rail={rail} of={name} /></div>
      <div ref={hold} className="pg-row" data-side={side}>{shown.map((one) => <button key={one.key} type="button" onClick={() => setLarge(one)}>{one.picture}<span>{one.says}</span></button>)}</div>
      <Dialog open={large !== null} onOpenChange={() => setLarge(null)}>
        <DialogContent size="complex" aria-describedby={undefined}><DialogHeader><DialogTitle>{name}</DialogTitle></DialogHeader><DialogBody>{large?.picture}</DialogBody></DialogContent>
      </Dialog>
    </section>
  )
}

/** Either all colors beside each other and one case to choose, or all cases and the colors to choose. */
function Gallery({ title, cases, casesAre, colors, children }: { title: string; cases: readonly { id: string; label: string }[]; casesAre: string; colors: number; children: (at: { cases: readonly string[]; colors: readonly number[]; all: 'colors' | 'cases' }) => ReactNode }) {
  const [all, setAll] = useState<'colors' | 'cases'>('colors'), [one, setOne] = useState(cases[0].id), [color, setColor] = useState(0)
  return (
    <main id="main-content" className="pg-gallery">
      <style>{`.pg-gallery{display:grid;grid-template-columns:minmax(0,1fr);gap:28px;max-width:1320px;margin:0 auto;padding:16px 16px 96px}.pg-gallery>header{position:sticky;top:0;z-index:5;display:grid;grid-template-columns:minmax(0,1fr);gap:10px;margin:0 -16px;padding:12px 16px;background:var(--background);border-bottom:1px solid var(--border)}.pg-gallery h1{font-size:1.25rem;font-weight:700}.pg-gallery h2{margin-bottom:10px;font-size:1.0625rem;font-weight:700}.pg-gallery h2 small{margin-inline-start:8px;font-size:.8125rem;font-weight:500;color:var(--muted-foreground)}.pg-row{display:flex;align-items:start;gap:14px;margin-inline:-16px;padding:2px 16px 14px;overflow-x:auto;scroll-snap-type:x proximity;scroll-padding-inline:16px;scrollbar-width:none}.pg-row button{flex:0 0 max(70vw,240px);max-width:404px;scroll-snap-align:start;cursor:zoom-in}.pg-row span:last-child{display:block;margin-top:8px;font-size:.8125rem;color:var(--muted-foreground);text-align:start}@media(min-width:760px){.pg-row button{flex-basis:calc((100% - 28px)/3)}.pg-row[data-side=lineups] button{flex-basis:calc((100% - 56px)/4.4)}.pg-row[data-side=tickets] button{flex-basis:calc((100% - 28px)/2.3);max-width:560px}}.pg-row[data-side=tickets] button{flex-basis:86vw}.pg-gallery section>div:first-child{display:flex;align-items:center;gap:12px;min-height:44px}.pg-gallery section>div:first-child h2{flex:1;margin:0}`}</style>
      <header>
        <h1>{title}</h1>
        <SegmentedControl options={[{ value: 'colors', label: 'All colors' }, { value: 'cases', label: casesAre }] as const} value={all} onValueChange={setAll} label="What stands beside each other" />
        {all === 'colors'
          ? <ChipGroup label="What is on it" scroll>{cases.map(({ id, label }) => <FilterChip key={id} selected={one === id} onClick={() => setOne(id)}>{label}</FilterChip>)}</ChipGroup>
          : <ChipGroup label="Colors" scroll>{COLOR_NAMES.slice(0, colors).map((name, i) => <FilterChip key={name} selected={color === i} onClick={() => setColor(i)}>{name} colors</FilterChip>)}</ChipGroup>}
      </header>
      {children(all === 'colors' ? { all, cases: [one], colors: Array.from({ length: colors }, (_, i) => i) } : { all, cases: cases.map(({ id }) => id), colors: [color] })}
    </main>
  )
}

// ---- Posters

/** As full as a bill can be: 120 entries on four days, artists who come back, sets played together and set labels. */
function fullest() {
  let festival = sampleFestival('Four Days of Everything', 120, 4)
  const { acts } = festival
  for (const [i, name] of [[5, 'Kestrel'], [31, 'Fen'], [60, 'Umber'], [88, 'Ondine']] as const) festival = playWith(festival, acts[i].id, { name })
  for (const [i, label] of [[1, 'Sunrise Set'], [9, 'Vinyl Set'], [40, 'Throwback Set'], [70, 'Detox Set'], [101, 'Live Set']] as const) festival = labelAct(festival, acts[i].id, label)
  return festival
}
/** Names as long as they come, for the festival and on the bill. */
function longest() {
  let festival: FestivalDocument = { ...newFestival(), name: 'The Extraordinarily Long Festival of Everybody I Ever Wanted to See' }
  for (const name of ['The Extraordinarily Long Orchestra of Northern Testville', 'Sable & Finch and the Midnight Ferry Company', 'Marisol Vega', 'The Society for the Preservation of Slow Dancing', 'Fen', 'Low Tide', 'Glass Harbor', 'Umber', 'Nightjar Social', 'Hexagon Sun Club']) festival = addAct(festival, { name }, 0)
  return labelAct(festival, festival.acts[1].id, 'Extended Sunrise Set')
}
const LINEUPS: { id: string; label: string; festival: FestivalDocument }[] = [
  { id: 'sets', label: '10, b2b and labels', festival: withSets(sampleFestival('Small Hours', 10, 1)) },
  { id: 'one', label: '1 artist', festival: sampleFestival('One Night', 1, 1) },
  { id: 'weekend', label: '30 on 3 days', festival: withSets(sampleFestival('The Long Weekend', 30, 3)) },
  { id: 'sixty', label: '60 on 2 days', festival: withSets(sampleFestival('Weekender', 60, 2)) },
  { id: 'full', label: '120 on 4 days', festival: fullest() },
  { id: 'long', label: 'Longest names', festival: longest() },
  { id: 'az', label: '60 from A to Z', festival: sampleFestival('Everybody I Ever Loved', 60, 1, { order: 'az' }) },
]
const CHANGED: readonly PosterDesign[] = ['desert', 'botanical', 'chrome', 'celestial']

export function PosterGallery() {
  return (
    <Gallery title={`${POSTER_DESIGNS.length} poster designs`} cases={LINEUPS} casesAre="All lineups" colors={POSTER_COLORS}>
      {({ cases, colors, all }) => POSTER_DESIGNS.map((design, i) => (
        <Designs key={design} name={POSTERS[design].name} note={i < 6 ? 'approved' : CHANGED.includes(design) ? 'new lettering' : 'satisfactory'} side={all === 'cases' ? 'lineups' : 'colors'} shown={cases.flatMap((id) => colors.map((color) => {
          const { label, festival } = LINEUPS.find((one) => one.id === id)!
          return { key: `${id}${color}`, says: all === 'cases' ? label : COLOR_NAMES[color], picture: <PosterPicture festival={{ ...festival, design, color }} /> }
        }))} />
      ))}
    </Gallery>
  )
}

// ---- Tickets

const USUAL: StubFacts = { showName: 'Night Bureau', day: '2026-12-04', venue: 'Paper Hall', city: 'Example City', code: 'EXC', stamp: 3, artists: ['Night Bureau', 'Paper Satellites', 'Umber'], no: 42, visit: 1, again: null }
const TICKETS: { id: string; label: string; facts: StubFacts; note: string; part: 'whole' | 'stub' }[] = [
  { id: 'whole', label: 'Whole ticket', facts: USUAL, note: '', part: 'whole' },
  { id: 'stub', label: 'Torn', facts: USUAL, note: '', part: 'stub' },
  { id: 'again', label: '5th visit and a note', facts: { ...USUAL, visit: 5, again: { artist: 'Night Bureau', times: 3 } }, note: 'Left of the sound desk', part: 'stub' },
  { id: 'long', label: 'Long names', facts: LONG, note: 'Balcony, row C', part: 'whole' },
  { id: 'short', label: 'Short name', facts: SHORT, note: '', part: 'whole' },
]
/** `poster` is the picture of a tour poster, for the design that is printed from one. */
export function TicketGallery({ poster }: { poster: string }) {
  return (
    <Gallery title={`${STUB_DESIGNS.length} ticket designs`} cases={TICKETS} casesAre="All tickets" colors={STUB_COLORS}>
      {({ cases, colors, all }) => STUB_DESIGNS.map((design, i) => (
        <Designs key={design} name={LOOKS[design].name} note={i < 5 ? 'as before' : 'new'} side="tickets" shown={cases.flatMap((id) => colors.map((color) => {
          const { label, facts, note, part } = TICKETS.find((one) => one.id === id)!
          return { key: `${id}${color}`, says: all === 'cases' ? label : COLOR_NAMES[color], picture: <TicketPicture document={{ format: STUB_FORMAT, design, color, note }} facts={facts} posterUrl={poster} part={part} torn={part === 'stub'} /> }
        }))} />
      ))}
    </Gallery>
  )
}
