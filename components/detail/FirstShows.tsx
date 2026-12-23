'use client'

import { useState } from 'react'
import { Layers } from 'lucide-react'
import { SeriesShowList, useSeriesShowPicker } from '@/components/SeriesShowPicker'
import { ActionButton, Button } from '@/components/ui/button'
import { SearchField } from '@/components/ui/search-field'
import { EmptyState } from '@/components/ui/state-panel'
import './group-page.css'

/** How many shows an empty group lists before "Show more". */
const FIRST = 6

/** A group without shows: its first ones are chosen on the page itself (FT-0378), from the list the Add shows dialog has. */
export function FirstShows({ seriesId, onAdded }: { seriesId: string; onAdded: () => void }) {
  const picker = useSeriesShowPicker({ active: true, seriesId, onAdded })
  const { query, setQuery, candidates, loadFailed, selected, saving, save, saveLabel, error } = picker
  const [limit, setLimit] = useState(FIRST)

  // Nothing to choose from: every show is in a group already.
  if (!query && !loadFailed && candidates?.length === 0) {
    return (
      <EmptyState icon={Layers} title="No shows yet"
        description="Every show in Show Tracker already belongs to a group. Create a new one with New show." />
    )
  }
  const rest = (candidates?.length ?? 0) - limit
  return (
    <section className="detail-section group-picker" aria-labelledby="group-first-shows">
      <div>
        <h2 id="group-first-shows" className="text-lg font-extrabold">No shows yet</h2>
        <p className="detail-quiet">Choose the first ones here. These don’t belong to a group; a show can be in one at a time.</p>
      </div>
      <SearchField value={query} onValueChange={(next) => { setQuery(next); setLimit(FIRST) }} label="Search shows to add" placeholder="Title, venue or city" />
      <div aria-live="polite" aria-busy={candidates === null}><SeriesShowList picker={picker} limit={limit} /></div>
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      <div className="group-picker-actions">
        <Button type="button" onClick={() => void save()} disabled={selected.size === 0} loading={saving}>{selected.size === 0 ? 'Add selected shows' : saveLabel}</Button>
        {!loadFailed && rest > 0 && <ActionButton type="button" onClick={() => setLimit(limit + 12)}>Show {Math.min(12, rest)} more</ActionButton>}
      </div>
    </section>
  )
}
