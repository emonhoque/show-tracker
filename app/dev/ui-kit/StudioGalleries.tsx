'use client'

import { useState } from 'react'
import { PosterPicture } from '@/components/studio/Drawn'
import { ChipGroup, FilterChip } from '@/components/ui/chip'
import { Dialog, DialogBody, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { SegmentedControl } from '@/components/ui/segmented-control'
import { POSTERS } from '@/lib/studio/draw/posters'
import { labelAct, playWith, POSTER_COLORS, POSTER_DESIGNS, type FestivalDocument, type PosterDesign } from '@/lib/studio/festival'
import { sampleFestival, withSets } from './StudioSheet'

// All poster designs to look through, in all their colors and with lineups of every size, before they are decided on. Only what is in sight is drawn.

/** As full as a bill can be: 120 entries on four days, artists who come back, sets played together and set labels. */
function fullest() {
  let festival = sampleFestival('Four Days of Everything', 120, 4)
  const { acts } = festival
  for (const [i, name] of [[5, 'Kestrel'], [31, 'Fen'], [60, 'Umber'], [88, 'Ondine']] as const) festival = playWith(festival, acts[i].id, { name })
  for (const [i, label] of [[1, 'Sunrise Set'], [9, 'Vinyl Set'], [40, 'Throwback Set'], [70, 'Detox Set'], [101, 'Live Set']] as const) festival = labelAct(festival, acts[i].id, label)
  return festival
}
const LINEUPS: { id: string; label: string; festival: FestivalDocument }[] = [
  { id: 'one', label: '1 artist', festival: sampleFestival('One Night', 1, 1) },
  { id: 'few', label: '5 artists', festival: sampleFestival('Small Hours', 5, 1) },
  { id: 'sets', label: 'b2b and labels', festival: withSets(sampleFestival('Small Hours', 12, 1)) },
  { id: 'weekend', label: '3 days', festival: withSets(sampleFestival('The Long Weekend', 36, 3)) },
  { id: 'full', label: '120 on 4 days', festival: fullest() },
  { id: 'az', label: 'A to Z', festival: sampleFestival('Everybody I Ever Loved', 60, 1, { order: 'az' }) },
  { id: 'days', label: 'A to Z, 2 days', festival: sampleFestival('Weekender', 44, 2, { order: 'az' }) },
]
const SIDES = [{ value: 'colors', label: 'All colors' }, { value: 'lineups', label: 'All lineups' }] as const

export function PosterGallery() {
  const [side, setSide] = useState<'colors' | 'lineups'>('colors'), [lineup, setLineup] = useState('sets'), [color, setColor] = useState(0), [large, setLarge] = useState<FestivalDocument | null>(null)
  const festival = LINEUPS.find(({ id }) => id === lineup)!.festival
  const shown = (design: PosterDesign) => (side === 'colors' ? Array.from({ length: POSTER_COLORS }, (_, one) => ({ key: `${one}`, says: ['First', 'Second', 'Third'][one], festival: { ...festival, design, color: one } })) : LINEUPS.map(({ id, label, festival: one }) => ({ key: id, says: label, festival: { ...one, design, color } })))
  return (
    <main id="main-content" className="pg-gallery">
      <style>{`.pg-gallery{display:grid;gap:28px;max-width:1320px;margin:0 auto;padding:16px 16px 96px}.pg-gallery>header{position:sticky;top:0;z-index:5;display:grid;gap:10px;margin:0 -16px;padding:12px 16px;background:var(--background);border-bottom:1px solid var(--border)}.pg-gallery h1{font-size:1.25rem;font-weight:700}.pg-gallery h2{margin-bottom:10px;font-size:1.0625rem;font-weight:700}.pg-gallery h2 small{margin-inline-start:8px;font-size:.8125rem;font-weight:500;color:var(--muted-foreground)}.pg-row{display:flex;gap:14px;margin-inline:-16px;padding:2px 16px 14px;overflow-x:auto;scroll-snap-type:x proximity;scroll-padding-inline:16px;scrollbar-width:none}.pg-row button{flex:0 0 max(70vw,240px);max-width:404px;scroll-snap-align:start;cursor:zoom-in}.pg-row span:last-child{display:block;margin-top:8px;font-size:.8125rem;color:var(--muted-foreground);text-align:start}@media(min-width:760px){.pg-row button{flex-basis:calc((100% - 28px)/3)}.pg-row[data-side=lineups] button{flex-basis:calc((100% - 56px)/4.4)}}`}</style>
      <header>
        <h1>{POSTER_DESIGNS.length} poster designs</h1>
        <SegmentedControl options={SIDES} value={side} onValueChange={setSide} label="What stands beside each other" />
        {side === 'colors'
          ? <ChipGroup label="Lineup" scroll>{LINEUPS.map(({ id, label }) => <FilterChip key={id} selected={lineup === id} onClick={() => setLineup(id)}>{label}</FilterChip>)}</ChipGroup>
          : <ChipGroup label="Colors" scroll>{['First colors', 'Second colors', 'Third colors'].map((label, i) => <FilterChip key={label} selected={color === i} onClick={() => setColor(i)}>{label}</FilterChip>)}</ChipGroup>}
      </header>
      {POSTER_DESIGNS.map((design, i) => (
        <section key={design} aria-label={POSTERS[design].name}>
          <h2>{POSTERS[design].name}{i < 6 && <small>approved</small>}</h2>
          <div className="pg-row" data-side={side}>{shown(design).map((one) => <button key={one.key} type="button" onClick={() => setLarge(one.festival)}><PosterPicture festival={one.festival} /><span>{one.says}</span></button>)}</div>
        </section>
      ))}
      <Dialog open={large !== null} onOpenChange={() => setLarge(null)}>
        <DialogContent size="complex" aria-describedby={undefined}><DialogHeader><DialogTitle>{large && POSTERS[large.design].name}</DialogTitle></DialogHeader><DialogBody>{large && <PosterPicture festival={large} />}</DialogBody></DialogContent>
      </Dialog>
    </main>
  )
}
