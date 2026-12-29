'use client'

// Showdown (FT-0394) on synthetic data: the real component and engine, with nothing saved and nothing read from a database. Every
// experience here is invented. Use it to try a round, a tie, Undo, a year, a restart and the suggestions without an account.

import { useState } from 'react'
import { Showdown } from '@/components/showdown/Showdown'
import { SegmentedControl } from '@/components/ui/segmented-control'
import { HALL_CATEGORIES, HALL_CATEGORY_LABELS, hallCandidates, type HallAttendedShow, type HallCategory, type HallSourceSeries } from '@/lib/hall-of-fame'
import type { ShowdownState } from '@/lib/showdown/state'

const id = (n: number) => `5d000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const FEST = id(900)
const ARTISTS = ['Aurora Fields', 'Night Signal', 'Copper Tide', 'Velvet Static', 'Glass Orchard', 'Low Sun', 'Paper Kites Club', 'Hollow Bloom']

/** Twelve invented shows over two years, one a three-day festival, each with one or two sets (one back to back, one with a label). */
const SHOWS: HallAttendedShow[] = Array.from({ length: 12 }, (_, i) => {
  const festival = i >= 9
  const year = i < 6 ? 2025 : 2026
  const date = festival ? `2026-08-${14 + (i - 9)}T20:00:00-04:00` : `${year}-${String((i % 6) * 2 + 1).padStart(2, '0')}-12T20:00:00-05:00`
  const headliner = ARTISTS[i % ARTISTS.length], partner = ARTISTS[(i + 3) % ARTISTS.length]
  return {
    id: id(i + 1), slug: null, title: festival ? `Synthetic Fest, day ${i - 8}` : `${headliner} Live`, date_time: date, venue: festival ? 'Meadow Grounds' : 'Harborline Hall',
    city: 'Boston, MA', poster_url: null, series_id: festival ? FEST : null,
    lineup: [
      { id: id(100 + i * 3), slot: 0, billed_name: headliner, artist_id: null, billing: 'Headliner', set_tag: i === 4 ? 'Sunrise set' : null, b2b_group: i === 2 ? 1 : null },
      ...(i === 2 ? [{ id: id(101 + i * 3), slot: 1, billed_name: partner, artist_id: null, billing: 'Headliner', set_tag: null, b2b_group: 1 }] : []),
      ...(i % 2 === 0 ? [{ id: id(102 + i * 3), slot: 2, billed_name: partner, artist_id: null, billing: 'Support', set_tag: null, b2b_group: null }] : []),
    ],
  }
})
const SERIES = new Map<string, HallSourceSeries>([[FEST, {
  id: FEST, slug: null, name: 'Synthetic Fest', artwork_url: null, type: 'festival',
  days: [...SHOWS.filter((show) => show.series_id === FEST), { id: id(50), date_time: '2025-08-15T20:00:00-04:00' }].map(({ id: day, date_time }) => ({ id: day, date_time })),
}]])
const ENTRIES = hallCandidates([...SHOWS, { id: id(50), slug: null, title: 'Synthetic Fest 2025', date_time: '2025-08-15T20:00:00-04:00', venue: 'Meadow Grounds', city: 'Boston, MA', poster_url: null, series_id: FEST, lineup: [] }], SERIES)

export function ShowdownKit() {
  const [category, setCategory] = useState<HallCategory>('concerts')
  const [states, setStates] = useState<ShowdownState>({})
  const [added, setAdded] = useState<ReadonlySet<string>>(new Set())
  return (
    <div className="grid max-w-xl gap-4">
      <SegmentedControl label="Category" value={category} onValueChange={setCategory} options={HALL_CATEGORIES.map((key) => ({ value: key, label: HALL_CATEGORY_LABELS[key].title }))} />
      <Showdown key={category} category={category} entries={ENTRIES[category]} state={states[category]} onState={(next) => setStates((current) => ({ ...current, [category]: next }))}
        chosen={added} full={added.size >= 3} onAdd={(entry) => setAdded((current) => new Set([...current, entry.key]))} />
    </div>
  )
}
