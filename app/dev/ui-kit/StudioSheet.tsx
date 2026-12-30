'use client'

import { useEffect, useState } from 'react'
import { loadLettering } from '@/components/journal/fonts'
import { loadPosterWith, loadTicketWith } from '@/components/studio/lettering'
import { Painted } from '@/components/journal/Painted'
import { loadStamp } from '@/lib/journal/draw/stamp'
import { addAct, joinActs, labelAct, moveAct, newFestival, POSTER_COLORS, POSTER_DESIGNS, splitDays, type DayCount, type FestivalDocument, type Tier } from '@/lib/studio/festival'
import { drawPoster, lookOf, planBill } from '@/lib/studio/draw/poster'
import { drawTicket, TICKET_ROOM } from '@/lib/studio/draw/stub'
import { STUB_COLORS, STUB_DESIGNS, STUB_FORMAT, type StubFacts } from '@/lib/studio/stub'

// Every design of the ticket stubs and the festival posters beside each other, for judging and for the checks in a browser. All names are made up.

export const NAMES = 'Aurora Vale,Night Bureau,Mira Solenne,Glass Pilots,Kestrel,Static Bloom,Orchid Machine,Velvet Harbor,Midnight Ferry,Hollow Coast,Lumen Drift,Marisol Vega,Mothwing,Pale Motorway,Neon Orchard,The Quiet Fires,Ivory Taxi,Sable & Finch,Halogen Twin,Papaya Riot,Tin Lantern,Coral Arcade,Rookery,Ondine,Lowtide Kids,Slowcoach,Paper Satellites,Fever Almanac,Umber,Juniper & Ash,Velour Static,Saint Copper,Juno Marrow,Hexagon Sun Club,Tidewater Priest,Low Ceremony,Glasswing Choir,Dial Tone Diary,Northbound Ghosts,The Lantern Thieves,Sugar Voltage,Cassiopeia Dunes,Violet Freight,Hana Solace,Mister Umbra,Carbon Lullaby,Pilot Whale,Ember & Oak,Deep Cut Dana,Magnolia Drum Unit,Kilo Tango,Silver Pharmacy,Theremin Tears,Ola Brightwater,Concrete Peaches,Wolf Parade Route,Nightjar Social,Bravo Mirage,Tomorrow Kids,Lazuli,Plastic Meridian,Honey Reactor,Ghost Orchard,Sundial Riders,Polar Disco,Cinder Vale,Amber Protocol,Jackal & June,Holloway Nine,Mineral Lake,Rose Quartz Radio,Tangerine Alibi,The Backroads,Subterranean Sam,Echo Valerie,Blue Motel,Fox Theory,Marble Hands,Vesper Lane,Wild Geometry,Example Artist One,Example Artist Two,Example Artist Three,Example Artist Four,Example Artist Five,Example Artist Six,Example Artist Seven,Example Artist Eight,Example Artist Nine,Example Artist Ten'.split(',')

export function sampleFestival(name: string, count: number, days: DayCount, change: Partial<FestivalDocument> = {}): FestivalDocument {
  let festival: FestivalDocument = { ...newFestival(), name }
  // More entries than names: artists come back, as they may.
  for (let i = 0; i < count; i++) festival = addAct(festival, { name: NAMES[i % NAMES.length] }, 0)
  const heads = Math.max(days, Math.min(4, Math.ceil(count / 9))), middle = heads + Math.round(count * 0.3)
  festival.acts.forEach(({ id }, i) => { festival = moveAct(festival, id, (i < heads ? 0 : i < middle ? 1 : 2) as Tier, null) })
  return { ...splitDays(festival, days), ...change }
}

/** The same bill with sets played back to back and with set labels, among them long ones. */
export function withSets(festival: FestivalDocument): FestivalDocument {
  const on = (tier: Tier, day = 0) => festival.acts.filter((act) => act.tier === tier && (festival.days === 1 || act.day === day)).map(({ id }) => id)
  const join = (ids: number[]) => { for (const other of ids.slice(1)) festival = joinActs(festival, ids[0], other) }
  join(on(0).slice(0, 2)); join(on(1).slice(0, 2)); join(on(2).slice(1, 4))
  const [head] = on(0, festival.days > 1 ? 1 : 0), [, middle] = on(1), [small] = on(2)
  for (const [id, label] of [[head, 'Sunrise Set'], [middle, 'Vinyl Set'], [small, 'Throwback Set'], [on(2).at(-1), 'Live Set']] as const) if (id) festival = labelAct(festival, id, label)
  return festival
}

export const LONG: StubFacts = { showName: 'The Odd Weather with a Rather Long Tour Name and Friends', day: '2025-11-15', venue: 'The Sample Amphitheater at Example Park', city: 'North Testville, Massachusetts', code: 'TST', stamp: 5, artists: ['The Odd Weather', 'Marisol Vega', 'Nightjar Social', 'Glasswing Choir', 'Umber', 'The Lantern Thieves', 'Sable & Finch'], no: 127, visit: 3, again: { artist: 'The Odd Weather', times: 4 } }
export const SHORT: StubFacts = { showName: 'Fen', day: '2025-04-02', venue: 'Lorem Room', city: 'Testville', code: 'TST', stamp: 2, artists: ['Fen'], no: 8, visit: 1, again: null }

export function StudioSheet({ of }: { of: string }) {
  const [ready, setReady] = useState(false)
  const some = new URLSearchParams(typeof window === 'undefined' ? '' : window.location.search).get('of')?.split(','), designs = some ? POSTER_DESIGNS.filter((one) => some.includes(one)) : POSTER_DESIGNS
  useEffect(() => { void Promise.all([...(of === 'stubs' ? STUB_DESIGNS.flatMap((design) => [LONG, SHORT].map((facts) => loadTicketWith({ design, note: '' }, facts))) : POSTER_DESIGNS.map((one) => loadPosterWith(one, NAMES.join('')))), loadLettering(`${NAMES.join('')}${JSON.stringify([LONG, SHORT])}`), loadStamp(LONG).catch(() => {}), loadStamp(SHORT).catch(() => {})]).then(() => setReady(true)) }, [of])
  useEffect(() => { if (ready && of !== 'stubs') Object.assign(window, { posterCheck: { drawPoster, planBill, lookOf, sampleFestival, withSets, designs: POSTER_DESIGNS } }) }, [ready, of])
  const { w, h } = TICKET_ROOM.stub, whole = w + TICKET_ROOM.door.w - 60
  return (
    <div data-ready={ready || undefined} style={{ display: 'grid', gridTemplateColumns: `repeat(${of === 'stubs' ? 4 : of === 'large' ? 3 : 6}, 1fr)`, gap: 12, padding: 12 }}>
      {of === 'stubs' ? STUB_DESIGNS.filter((one) => !some || some.includes(one)).flatMap((design) => Array.from({ length: STUB_COLORS }, (_, color) => (
        <Painted key={`${design}${color}`} className="w-full" width={Math.round(whole * 0.5)} height={Math.round(h * 0.5)} of={String(ready)} paint={(x) => {
          if (!ready) return
          const facts = color % 2 ? SHORT : LONG, view = { document: { format: STUB_FORMAT, design, color, note: color % 2 ? 'Balcony, row C' : 'Left of the sound desk' }, facts, poster: null } as const
          x.scale(0.5, 0.5)
          drawTicket(x, view, 'door')
          x.translate(TICKET_ROOM.door.w - 60, 0)
          drawTicket(x, view, 'stub')
        }} />
      ))) : designs.flatMap((design) => (of === 'large' ? [
        withSets(sampleFestival('The Long Weekend', 32, 3, { design, color: 0 })), withSets(sampleFestival('Small Hours', 9, 1, { design, color: 1 })), withSets(sampleFestival('Four Days of Everything', 120, 4, { design, color: 2 })),
      ] : of === 'sets' ? [
        withSets(sampleFestival('Small Hours', 9, 1, { design, color: 0 })), withSets(sampleFestival('The Long Weekend', 32, 3, { design, color: 1 })), withSets(sampleFestival('Everybody I Ever Loved', 40, 2, { design, color: 2 % POSTER_COLORS, order: 'az' })),
        withSets(sampleFestival('All Together Now', 60, 1, { design, color: 0, order: 'az' })), withSets(sampleFestival('Four Days of Everything', 110, 4, { design, color: 1 })), labelAct(withSets(sampleFestival('One Night', 4, 1, { design, color: 2 % POSTER_COLORS })), 1, 'The Very Long Extended Sunrise Vinyl Set'),
      ] : [
        sampleFestival('The Long Weekend', 30, 3, { design, color: 0 }), sampleFestival('Small Hours', 5, 1, { design, color: 1 }), sampleFestival('Everybody I Ever Loved', 90, 1, { design, color: 2 % POSTER_COLORS, order: 'az' }), sampleFestival('Four Days of Everything', 90, 4, { design, color: 0 }), sampleFestival('Weekender', 40, 2, { design, color: 1, order: 'az' }), sampleFestival('', 1, 1, { design, color: 2 }),
      ]).map((festival, i) => <Painted key={`${design}${i}`} className="w-full" width={of === 'large' ? 864 : 432} height={of === 'large' ? 1080 : 540} of={String(ready)} paint={(x) => { if (!ready) return; const wide = of === 'large' ? 864 : 432; x.scale(wide / 1080, wide / 1080); drawPoster(x, festival, wide) }} />))}
    </div>
  )
}
