'use client'

// Global search with a made-up index, so the kit makes no request. "none" and "error" reach those states.

import { GlobalSearchButton, GlobalSearchProvider, type SearchLoader } from '@/components/GlobalSearch'
import type { SearchGroup } from '@/lib/global-search'

const groups: SearchGroup[] = [
  {
    type: 'shows', label: 'Shows', more: true, results: [
      { id: 's1', name: 'Tiësto: Prismatic', context: 'Sat Mar 7, 2026 · Café Étoile, Montréal', imageUrl: null, href: '/shows/example' },
      { id: 's2', name: 'An exceptionally long festival name that has to wrap onto a second line on a narrow phone', context: 'Fri Aug 14, 2026 · The Fairgrounds, Springfield', imageUrl: null, href: '/shows/example-2' },
    ],
  },
  { type: 'artists', label: 'Artists', more: false, results: [{ id: 'a1', name: 'Tiësto', context: '3 shows', imageUrl: null, href: '/artists/example' }] },
  { type: 'venues', label: 'Venues', more: false, results: [{ id: 'v1', name: 'Café Étoile', context: 'Montréal · 12 shows', imageUrl: null, href: '/venues/example' }] },
  { type: 'series', label: 'Groups', more: false, results: [{ id: 'g1', name: 'Prismatic Tour', context: '4 shows', imageUrl: null, href: '/series/example' }] },
  { type: 'members', label: 'Members', more: false, results: [{ id: 'm1', name: 'Sample Member', context: '@sample', imageUrl: null, href: '/members/sample' }] },
]

const load: SearchLoader = async (query) => {
  if (query.toLowerCase() === 'error') throw new Error('Preview failure')
  return query.toLowerCase() === 'none' ? [] : groups
}

export function GlobalSearchSpecimen() {
  return (
    <GlobalSearchProvider load={load}>
      <div className="flex items-center gap-2">
        <GlobalSearchButton />
        <p className="text-sm text-muted-foreground">Global search with a made-up index. Search “none” or “error” for those states.</p>
      </div>
    </GlobalSearchProvider>
  )
}
