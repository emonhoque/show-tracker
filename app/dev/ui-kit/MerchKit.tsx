'use client'

import { useState } from 'react'
import { Plus } from 'lucide-react'
import { FinancialPrivacyProvider, PrivacyToggle, PrivateValue, useFinancialPrivacy } from '@/components/FinancialPrivacy'
import { MerchArtists } from '@/components/MerchArtists'
import { MerchFilterDialog, merchFilterCount, MerchToolbar, passesMerchFilters, type MerchFilterState } from '@/components/MerchFilters'
import { MerchItemDialog } from '@/components/MerchItemDialog'
import { MerchShelves } from '@/components/MerchShelves'
import { ActionButton } from '@/components/ui/button'
import { formatPriceMinor, isPriceSort, sortMerch, type MerchSort } from '@/lib/merch'
import { groupMerchByArtist, merchArtists } from '@/lib/merch-shelves'
import { matchesSearch } from '@/lib/search'
import type { MerchItem } from '@/lib/types'
import { syntheticMerch } from './kit-data'

const ARTISTS = merchArtists(syntheticMerch)

/** The Merch page's parts together, with made-up items: toolbar, artist selector, shelves, filters and one item's dialog. */
export function MerchKit() {
  return <FinancialPrivacyProvider><Collection /></FinancialPrivacyProvider>
}

function Collection() {
  const { revealed } = useFinancialPrivacy()
  const [search, setSearch] = useState('')
  const [filters, setFilters] = useState<MerchFilterState>({ category: '', flags: [] })
  const [filtersOpen, setFiltersOpen] = useState(false)
  const [sort, setSort] = useState<MerchSort>('newest')
  const [artist, setArtist] = useState<string | null>(null)
  const [viewing, setViewing] = useState<{ item: MerchItem; open: boolean } | null>(null)
  const close = () => setViewing((current) => current && { ...current, open: false })
  const activeSort = isPriceSort(sort) && !revealed ? 'newest' : sort
  const found = sortMerch(syntheticMerch.filter((item) => passesMerchFilters(item, filters)
    && matchesSearch([item.name, item.artist_name, item.show?.title, item.notes], search)), activeSort)
  const groups = groupMerchByArtist(found, ARTISTS, activeSort === 'artist' ? 'name' : 'size')
  const shown = artist ? groups.filter(({ key }) => key === artist) : groups
  return (
    <div className="merch-layout">
      <MerchToolbar search={search} onSearchChange={setSearch} filterCount={merchFilterCount(filters)} onOpenFilters={() => setFiltersOpen(true)}
        summary={<>
          <p><b>{syntheticMerch.length} items</b> from 3 artists</p>
          <p className="merch-spent">Spent <PrivateValue size="sm">{formatPriceMinor(10200)}</PrivateValue><PrivacyToggle subject="merch prices" iconOnly /></p>
        </>}
        actions={<ActionButton variant="default" iconOnly="mobile"><Plus aria-hidden="true" /><span className="max-sm:sr-only">Add item</span></ActionButton>} />
      <MerchArtists groups={groups} total={found.length} selected={artist} onSelect={setArtist} />
      <MerchShelves groups={shown} single={artist !== null} onOpen={(item) => setViewing({ item, open: true })} />
      <MerchFilterDialog open={filtersOpen} onOpenChange={setFiltersOpen} items={syntheticMerch} matching={found.length}
        filters={filters} onChange={setFilters} sort={activeSort} onSortChange={setSort} pricesRevealed={revealed} />
      <MerchItemDialog item={viewing?.item ?? null} open={viewing?.open ?? false} onOpenChange={(open) => { if (!open) close() }} onEdit={close} onDelete={close} />
    </div>
  )
}
