'use client'

import { MerchLoading } from '@/components/PageLoading'
import { useState, useEffect, useCallback, useMemo, useRef } from 'react'
import { wholeMerchCollection, type MerchListAnswer } from '@/lib/merch-collection'
import { failureText } from '@/lib/failure-text'
import { useOwnProfile } from '@/lib/hooks/use-own-profile'
import { useReturnedScroll, useReturnMemory } from '@/lib/navigation-history'
import { answerKeeper, useFirstAnswer, useOpensDrawn } from '@/lib/page-answers'
import { useRememberedIn } from '@/lib/page-memory'
import { ProfileLoadError } from '@/components/ProfileLoadError'
import { ProfileShell } from '@/components/ProfileShell'
import { MerchArtists } from '@/components/MerchArtists'
import { MerchEmptyState } from '@/components/MerchEmptyState'
import { MerchErrorState } from '@/components/MerchErrorState'
import { merchFilterCount, MerchFilterDialog, MerchToolbar, passesMerchFilters, type MerchFlag } from '@/components/MerchFilters'
import { MerchItemDialog } from '@/components/MerchItemDialog'
import { MerchShelves, MerchShelvesSkeleton } from '@/components/MerchShelves'
import '@/components/merch.css'
import { AddMerchModal } from '@/components/AddMerchModal'
import { EditMerchModal } from '@/components/EditMerchModal'
import { DeleteMerchDialog } from '@/components/DeleteMerchDialog'
import { useToast } from '@/components/ui/toast'
import { ActionButton, Button } from '@/components/ui/button'
import { FinancialPrivacyProvider, PrivacyToggle, PrivateValue, useFinancialPrivacy } from '@/components/FinancialPrivacy'
import { Plus } from 'lucide-react'
import { MerchItem, MerchStats } from '@/lib/types'
import { useIsClient } from '@/lib/hooks/browser-state'
import { ReturningPage } from '@/components/ReturningPage'
import { formatPriceMinor, getCategoryLabel, isPriceSort, PURCHASE_SOURCES, sortMerch } from '@/lib/merch'
import { groupMerchByArtist, merchArtists, merchShelves } from '@/lib/merch-shelves'
import { useMerchSort } from '@/lib/hooks/use-merch-sort'
import { matchesSearch } from '@/lib/search'

interface Profile {
  display_name: string
}

export default function MerchPage() {
  // Prices and spending totals are concealed by default on every visit; the
  // provider's state is created fresh with the page and never persisted.
  return (
    <ReturningPage pageKey="merch">
      <FinancialPrivacyProvider followPreference>
        <MerchContent />
      </FinancialPrivacyProvider>
    </ReturningPage>
  )
}

function MerchContent() {
  const mounted = useIsClient()
  const drawn = useOpensDrawn()
  const { profile, loadFailed: profileFailed, retry: retryProfile } = useOwnProfile<Profile>()
  const first = useFirstAnswer<MerchListAnswer<MerchItem>>('/api/merch')
  const firstStats = useFirstAnswer<MerchStats>('/api/merch/stats')
  const [allItems, setAllItems] = useState<MerchItem[]>(first?.data.items ?? [])
  // The first page alone would put the artists in an order that changes when the rest arrives, so the page waits for the whole collection.
  const [loading, setLoading] = useState(!first || Boolean(first.data.pagination?.hasNext))
  const [error, setError] = useState<string | null>(null)
  const [stats, setStats] = useState<MerchStats | null>(firstStats?.data ?? null)

  // Filters, kept with the place on the page for a return with Back.
  const memory = useReturnMemory('merch')
  useReturnedScroll(memory, !loading && Boolean(profile))
  const [search, setSearch] = useRememberedIn(memory, 'search', '')
  const [category, setCategory] = useRememberedIn(memory, 'category', '')
  const [flags, setFlags] = useRememberedIn<readonly MerchFlag[]>(memory, 'flags', [])
  // The chosen artist's key (lib/merch-shelves.ts); one that is no longer in the collection counts as All.
  const [chosenArtist, setChosenArtist] = useRememberedIn<string | null>(memory, 'artist', null)
  const filters = useMemo(() => ({ category, flags }), [category, flags])

  // Sort (FT-0114): a device-local choice, restored on the next visit. A price order is applied only while prices are
  // revealed (DEC-012), and they are concealed on every visit, so a saved price order shows newest added until Reveal.
  const [sort, setSort] = useMerchSort()
  const { revealed: pricesRevealed } = useFinancialPrivacy()
  const activeSort = isPriceSort(sort) && !pricesRevealed ? 'newest' : sort

  // Dialogs. An item stays set while its dialog closes, so the dialog does not empty itself first.
  const [filtersOpen, setFiltersOpen] = useState(false)
  const [showAddModal, setShowAddModal] = useState(false)
  const [viewing, setViewing] = useState<{ item: MerchItem; open: boolean } | null>(null)
  const [showEditModal, setShowEditModal] = useState(false)
  const [editingItem, setEditingItem] = useState<MerchItem | null>(null)
  const [deletingItem, setDeletingItem] = useState<MerchItem | null>(null)
  const [showDeleteDialog, setShowDeleteDialog] = useState(false)
  const [deleting, setDeleting] = useState(false)

  const { showToast } = useToast()

  // After a change the collection is read again quietly: the shelves, the place and the focus stay.
  const fetchMerch = useCallback(async (quiet = false) => {
    if (!quiet) {
      setLoading(true)
      setError(null)
    }

    try {
      const keep = answerKeeper('/api/merch')
      const res = await fetch('/api/merch')
      if (!res.ok) throw new Error('Your collection could not be loaded.')

      const data = await res.json()
      // With more than one page, the first being unchanged says nothing about the rest.
      if (keep(data) || !quiet || data.pagination?.hasNext) setAllItems(await wholeMerchCollection<MerchItem>(data))
      setError(null)
    } catch (err) {
      if (quiet) {
        showToast({ title: 'Your collection could not be refreshed', description: 'What you see may be out of date. Check your connection and reload the page.', type: 'error' })
        return
      }
      setError(failureText(err, 'Your collection could not be loaded.'))
    } finally {
      setLoading(false)
    }
  }, [showToast])

  // Filters are applied client-side to the one fetched collection, so
  // changing a filter is instant and never re-requests or flashes skeletons.
  const artists = useMemo(() => merchArtists(allItems), [allItems])
  const found = useMemo(() => {
    const wanted = search.trim()
    const matching = allItems.filter((item) => passesMerchFilters(item, filters) && (!wanted || matchesSearch([
      item.name, item.artist_name, artists.get(item.id)?.name, item.variant, item.notes, getCategoryLabel(item.category),
      PURCHASE_SOURCES.find(({ value }) => value === item.purchase_source)?.label, item.show?.title, item.show?.venue,
    ], wanted)))
    return sortMerch(matching, activeSort)
  }, [allItems, artists, search, filters, activeSort])

  // The artists of what was found, in the order of the shelves. The chosen one stays among them, even with nothing found.
  const selected = useMemo(() => [...artists.values()].find(({ key }) => key === chosenArtist) ?? null, [artists, chosenArtist])
  const groups = useMemo(() => groupMerchByArtist(found, artists, activeSort === 'artist' ? 'name' : 'size'), [found, artists, activeSort])
  const faces = selected && !groups.some(({ key }) => key === selected.key) ? [...groups, { ...selected, items: [] }] : groups
  const shown = selected ? groups.filter(({ key }) => key === selected.key) : groups
  // The items as they stand on the page, one after another.
  const items = useMemo(() => {
    const { shelves, singles } = merchShelves(shown)
    return [...shelves, ...singles].flatMap((group) => group.items)
  }, [shown])

  const fetchStats = useCallback(async () => {
    try {
      const keep = answerKeeper('/api/merch/stats')
      const res = await fetch('/api/merch/stats')
      if (res.ok) {
        const data = await res.json()
        keep(data)
        setStats(data)
      }
    } catch {
      // Stats are non-critical, don't show error
    }
  }, [])

  // Loaded alongside the profile, not after it: the routes verify the session themselves (P9-27). What came with the page is not
  // read again; what was kept from the last visit is, behind the page.
  const opening = useRef({ items: first, stats: firstStats })
  useEffect(() => {
    queueMicrotask(() => {
      if (!opening.current.items?.current || opening.current.items.data.pagination?.hasNext) fetchMerch(Boolean(opening.current.items))
      if (!opening.current.stats?.current) fetchStats()
    })
  }, [fetchMerch, fetchStats])

  // Where the keyboard goes once a dialog closes, when that is not the control that opened it: the tile of this item, or with '' the
  // way to add one. Deleting closes two dialogs, one after the other, and both land on the same place.
  const returnTo = useRef<string | null>(null)
  const layout = useRef<HTMLDivElement>(null)
  const focusTile = (event: Event) => {
    if (returnTo.current === null) return
    const page = layout.current
    const next = (returnTo.current && page?.querySelector<HTMLElement>(`[data-merch-item="${returnTo.current}"]`))
      || page?.querySelector<HTMLElement>('[data-merch-add], [data-slot="state-panel"] button')
    if (!next) return
    event.preventDefault()
    next.focus({ preventScroll: true })
  }

  const handleOpen = (item: MerchItem) => {
    returnTo.current = null
    setViewing({ item, open: true })
  }
  const closeItem = () => setViewing((current) => current && { ...current, open: false })

  const handleEdit = (item: MerchItem) => {
    returnTo.current = item.id
    closeItem()
    setEditingItem(item)
    setShowEditModal(true)
  }

  const handleDeletePrompt = (item: MerchItem) => {
    setDeletingItem(item)
    setShowDeleteDialog(true)
  }

  const handleDeleteConfirm = async () => {
    if (!deletingItem) return
    setDeleting(true)

    try {
      const res = await fetch(`/api/merch/${deletingItem.id}`, { method: 'DELETE' })
      if (!res.ok) throw new Error('Could not delete item')

      showToast({ title: 'Item deleted', type: 'success' })
      const index = items.findIndex((item) => item.id === deletingItem.id)
      returnTo.current = (items[index + 1] ?? items[index - 1])?.id ?? ''
      setAllItems((all) => all.filter((item) => item.id !== deletingItem.id))
      setShowDeleteDialog(false)
      closeItem()
      fetchMerch(true)
      fetchStats()
    } catch {
      showToast({ title: 'Delete failed', description: 'Could not delete the item.', type: 'error' })
    } finally {
      setDeleting(false)
    }
  }

  const handleItemAdded = () => {
    fetchMerch(true)
    fetchStats()
  }

  const handleItemUpdated = () => {
    fetchMerch(true)
    fetchStats()
  }

  const clearFilters = () => {
    setSearch('')
    setCategory('')
    setFlags([])
  }
  const clearAll = () => {
    clearFilters()
    setChosenArtist(null)
  }

  if (profileFailed) return <ProfileLoadError page="Merch" onRetry={retryProfile} />

  if (!drawn || !profile) {
    return (
      <ProfileShell title="Merch">
        <MerchLoading />
      </ProfileShell>
    )
  }

  const hasCollection = allItems.length > 0
  // Reveal / Hide only when some price is recorded (FC-048, QA-017); the total covers items beyond the loaded page.
  const hasPrices = (stats?.totalSpent ?? 0) > 0 || allItems.some(i => (i.purchase_price_minor ?? 0) > 0)
  const narrowed = search.trim() !== '' || merchFilterCount(filters) > 0
  const pieces = allItems.reduce((sum, item) => sum + item.quantity, 0)
  const artistCount = new Set([...artists.values()].map(({ key }) => key)).size

  return (
    <>
      <ProfileShell title="Merch">
        <div ref={layout} className="merch-layout">
          {/* An empty collection has nothing to search or sort: its own state offers the first item. */}
          {hasCollection && !loading && (
            <MerchToolbar
              search={search}
              onSearchChange={setSearch}
              filterCount={merchFilterCount(filters)}
              onOpenFilters={() => setFiltersOpen(true)}
              summary={
                <>
                  <p>
                    <b>{allItems.length} {allItems.length === 1 ? 'item' : 'items'}</b>
                    {pieces > allItems.length && ` (${pieces} pieces)`} from {artistCount} {artistCount === 1 ? 'artist' : 'artists'}
                  </p>
                  {/* Only when some item has a price to conceal (FC-048, QA-017). */}
                  {hasPrices && (
                    <p className="merch-spent">
                      {stats ? <>Spent <PrivateValue size="sm">{formatPriceMinor(stats.totalSpent)}</PrivateValue></> : 'Prices'}
                      <PrivacyToggle subject="merch prices" iconOnly />
                    </p>
                  )}
                </>
              }
              actions={
                <ActionButton type="button" variant="default" iconOnly="mobile" data-merch-add="" onClick={() => setShowAddModal(true)}>
                  <Plus aria-hidden="true" />
                  <span className="max-sm:sr-only">Add item</span>
                </ActionButton>
              }
            />
          )}

          {loading ? (
            <MerchShelvesSkeleton />
          ) : error ? (
            <MerchErrorState error={error} onRetry={() => void fetchMerch()} />
          ) : !hasCollection ? (
            <MerchEmptyState onAddItem={() => setShowAddModal(true)} />
          ) : (
            <>
              <MerchArtists groups={faces} total={found.length} selected={selected?.key ?? null} onSelect={setChosenArtist} undecided={!mounted} />
              {/* Always here, so that a screen reader hears it change. */}
              <div className="merch-found" data-empty={!narrowed || undefined}>
                <p aria-live="polite">{narrowed ? `${items.length} of ${allItems.length} items` : ''}</p>
                {narrowed && <Button type="button" variant="ghost" size="sm" onClick={clearFilters}>Clear filters</Button>}
              </div>
              {items.length === 0
                ? <MerchEmptyState filtered onClearFilters={clearAll} />
                : <MerchShelves groups={shown} single={selected !== null} onOpen={handleOpen} undecided={!mounted} />}
            </>
          )}
        </div>
      </ProfileShell>

      {/* Dialogs */}
      <MerchFilterDialog
        open={filtersOpen}
        onOpenChange={setFiltersOpen}
        items={allItems}
        matching={items.length}
        filters={filters}
        onChange={(next) => { setCategory(next.category); setFlags(next.flags) }}
        sort={activeSort}
        onSortChange={setSort}
        pricesRevealed={pricesRevealed}
      />

      <MerchItemDialog
        item={viewing?.item ?? null}
        open={viewing?.open ?? false}
        onOpenChange={(open) => { if (!open) closeItem() }}
        onEdit={handleEdit}
        onDelete={handleDeletePrompt}
        onCloseAutoFocus={(event) => { if (showEditModal) event.preventDefault(); else focusTile(event) }}
      />

      <AddMerchModal
        open={showAddModal}
        onOpenChange={setShowAddModal}
        onItemAdded={handleItemAdded}
      />

      <EditMerchModal
        open={showEditModal}
        onOpenChange={setShowEditModal}
        item={editingItem}
        onItemUpdated={handleItemUpdated}
        onCloseAutoFocus={focusTile}
      />

      <DeleteMerchDialog
        open={showDeleteDialog}
        onOpenChange={setShowDeleteDialog}
        itemName={deletingItem?.name ?? ''}
        onConfirm={handleDeleteConfirm}
        loading={deleting}
        onCloseAutoFocus={focusTile}
      />
    </>
  )
}
