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
import { MerchCard } from '@/components/MerchCard'
import { MerchCardSkeleton } from '@/components/MerchCardSkeleton'
import { MerchEmptyState } from '@/components/MerchEmptyState'
import { MerchErrorState } from '@/components/MerchErrorState'
import { MerchFilters } from '@/components/MerchFilters'
import { MerchStatsBar } from '@/components/MerchStatsBar'
import '@/components/merch.css'
import { AddMerchModal } from '@/components/AddMerchModal'
import { EditMerchModal } from '@/components/EditMerchModal'
import { DeleteMerchDialog } from '@/components/DeleteMerchDialog'
import { useToast } from '@/components/ui/toast'
import { ActionButton } from '@/components/ui/button'
import { FinancialPrivacyProvider, PrivacyToggle, useFinancialPrivacy } from '@/components/FinancialPrivacy'
import { Plus } from 'lucide-react'
import { MerchItem, MerchStats } from '@/lib/types'
import { useIsClient } from '@/lib/hooks/browser-state'
import { ReturningPage } from '@/components/ReturningPage'
import { getCategoryLabel, isPriceSort, sortMerch } from '@/lib/merch'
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
  const [loading, setLoading] = useState(!first)
  const [error, setError] = useState<string | null>(null)
  const [stats, setStats] = useState<MerchStats | null>(firstStats?.data ?? null)
  // Starts loading so the first paint holds the statistics row's place (an empty first paint, then the row, shifted the page).
  const [statsLoading, setStatsLoading] = useState(!firstStats)

  // Filters, kept with the place on the page for a return with Back.
  const memory = useReturnMemory('merch')
  useReturnedScroll(memory, !loading && Boolean(profile))
  const [search, setSearch] = useRememberedIn(memory, 'search', '')
  const [selectedCategory, setSelectedCategory] = useRememberedIn(memory, 'category', '')
  const [selectedArtist, setSelectedArtist] = useRememberedIn(memory, 'artist', '')
  const [signedOnly, setSignedOnly] = useRememberedIn(memory, 'signed', false)
  const [customOnly, setCustomOnly] = useRememberedIn(memory, 'custom', false)
  const [showLinkedOnly, setShowLinkedOnly] = useRememberedIn(memory, 'linked', false)

  // Sort (FT-0114): a device-local choice, restored on the next visit. A price order is applied only while prices are
  // revealed (DEC-012), and they are concealed on every visit, so a saved price order shows newest added until Reveal.
  const [sort, setSort] = useMerchSort()
  const { revealed: pricesRevealed } = useFinancialPrivacy()
  const activeSort = isPriceSort(sort) && !pricesRevealed ? 'newest' : sort

  // Modals
  const [showAddModal, setShowAddModal] = useState(false)
  const [showEditModal, setShowEditModal] = useState(false)
  const [editingItem, setEditingItem] = useState<MerchItem | null>(null)
  const [showDeleteDialog, setShowDeleteDialog] = useState(false)
  const [deletingItemId, setDeletingItemId] = useState<string | null>(null)
  const [deletingItemName, setDeletingItemName] = useState('')
  const [deleting, setDeleting] = useState(false)

  const { showToast } = useToast()

  // After a change the collection is read again quietly: the cards, the place and the focus stay.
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
  const items = useMemo(() => {
    let filtered = allItems
    // Instant, case-insensitive search over the loaded collection (no request).
    if (search.trim()) {
      filtered = filtered.filter(i =>
        matchesSearch(
          [i.name, i.artist_name, i.variant, i.notes, getCategoryLabel(i.category), i.show?.title, i.show?.venue],
          search,
        ),
      )
    }
    if (selectedCategory) filtered = filtered.filter(i => i.category === selectedCategory)
    if (selectedArtist) filtered = filtered.filter(i => i.artist_name === selectedArtist)
    if (signedOnly) filtered = filtered.filter(i => i.is_signed)
    if (customOnly) filtered = filtered.filter(i => i.is_custom)
    if (showLinkedOnly) filtered = filtered.filter(i => i.show_id)
    return sortMerch(filtered, activeSort)
  }, [allItems, search, selectedCategory, selectedArtist, signedOnly, customOnly, showLinkedOnly, activeSort])

  const availableArtists = useMemo(
    () => [...new Set(allItems.map(i => i.artist_name))].sort(),
    [allItems],
  )
  const availableCategories = useMemo(() => [...new Set(allItems.map(i => i.category))], [allItems])
  const categoryCounts = useMemo(() => {
    const counts: Record<string, number> = {}
    for (const item of allItems) counts[item.category] = (counts[item.category] ?? 0) + 1
    return counts
  }, [allItems])

  const fetchStats = useCallback(async (quiet = false) => {
    if (!quiet) setStatsLoading(true)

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
    } finally {
      setStatsLoading(false)
    }
  }, [])

  // Loaded alongside the profile, not after it: the routes verify the session themselves (P9-27). What came with the page is not
  // read again; what was kept from the last visit is, behind the page.
  const opening = useRef({ items: first, stats: firstStats })
  useEffect(() => {
    queueMicrotask(() => {
      if (!opening.current.items?.current || opening.current.items.data.pagination?.hasNext) fetchMerch(Boolean(opening.current.items))
      if (!opening.current.stats?.current) fetchStats(Boolean(opening.current.stats))
    })
  }, [fetchMerch, fetchStats])

  const handleEdit = (item: MerchItem) => {
    setEditingItem(item)
    setShowEditModal(true)
  }

  const handleDeletePrompt = (itemId: string, itemName: string) => {
    setDeletingItemId(itemId)
    setDeletingItemName(itemName)
    setShowDeleteDialog(true)
  }

  // Once the item's card and its menu button are gone, the keyboard goes on from the card that takes its place.
  const afterDelete = useRef<string | null>(null)
  const layout = useRef<HTMLDivElement>(null)
  const focusAfterDelete = (event: Event) => {
    if (afterDelete.current === null) return
    const next = layout.current?.querySelector<HTMLElement>(afterDelete.current ? `[data-merch-item="${afterDelete.current}"] .merch-card-menu` : '[data-merch-add], [data-slot="state-panel"] button')
    afterDelete.current = null
    if (!next) return
    event.preventDefault()
    next.focus({ preventScroll: true })
  }

  const handleDeleteConfirm = async () => {
    if (!deletingItemId) return
    setDeleting(true)

    try {
      const res = await fetch(`/api/merch/${deletingItemId}`, { method: 'DELETE' })
      if (!res.ok) throw new Error('Could not delete item')

      showToast({ title: 'Item deleted', type: 'success' })
      const index = items.findIndex((item) => item.id === deletingItemId)
      afterDelete.current = (items[index + 1] ?? items[index - 1])?.id ?? ''
      setAllItems((all) => all.filter((item) => item.id !== deletingItemId))
      setShowDeleteDialog(false)
      setDeletingItemId(null)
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

  const clearAllFilters = () => {
    setSearch('')
    setSelectedCategory('')
    setSelectedArtist('')
    setSignedOnly(false)
    setCustomOnly(false)
    setShowLinkedOnly(false)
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
  const hasPricedItems = allItems.some(i => (i.purchase_price_minor ?? 0) > 0)

  return (
    <>
      <ProfileShell title="Merch">
        <div ref={layout} className="merch-layout">
          <MerchStatsBar stats={stats} loading={statsLoading} />

          {/* An empty collection has nothing to search or sort: its own state offers the first item. */}
          {(hasCollection || loading) && <MerchFilters
            search={search}
            onSearchChange={setSearch}
            selectedCategory={selectedCategory}
            selectedArtist={selectedArtist}
            signedOnly={signedOnly}
            customOnly={customOnly}
            showLinkedOnly={showLinkedOnly}
            availableCategories={availableCategories}
            categoryCounts={categoryCounts}
            availableArtists={availableArtists}
            hasSigned={allItems.some(i => i.is_signed)}
            hasCustom={allItems.some(i => i.is_custom)}
            hasShowLinked={allItems.some(i => i.show_id)}
            filteredCount={items.length}
            totalCount={allItems.length}
            sort={activeSort}
            hasPrices={hasPricedItems}
            pricesRevealed={pricesRevealed}
            onSortChange={setSort}
            onCategoryChange={setSelectedCategory}
            onArtistChange={setSelectedArtist}
            onSignedToggle={setSignedOnly}
            onCustomToggle={setCustomOnly}
            onShowLinkedToggle={setShowLinkedOnly}
            onClearAll={clearAllFilters}
            actions={
              <>
                {/* Only when some item has a price to conceal (FC-048, QA-017). */}
                {hasPrices && <PrivacyToggle subject="merch prices" />}
                <ActionButton type="button" variant="default" data-merch-add="" onClick={() => setShowAddModal(true)}>
                  <Plus aria-hidden="true" />
                  Add Item
                </ActionButton>
              </>
            }
          />}

          {loading ? (
            <div className="merch-grid" aria-hidden="true">
              {Array.from({ length: 8 }).map((_, i) => (
                <MerchCardSkeleton key={i} />
              ))}
            </div>
          ) : error ? (
            <MerchErrorState error={error} onRetry={() => void fetchMerch()} />
          ) : items.length === 0 ? (
            <MerchEmptyState
              onAddItem={() => setShowAddModal(true)}
              filtered={hasCollection}
              onClearFilters={clearAllFilters}
            />
          ) : (
            <div className="merch-grid" data-undecided={mounted ? undefined : 'merch'}>
              {items.map(item => (
                <MerchCard
                  key={item.id}
                  item={item}
                  onEdit={handleEdit}
                  onDelete={handleDeletePrompt}
                />
              ))}
            </div>
          )}
        </div>
      </ProfileShell>

      {/* Modals */}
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
      />

      <DeleteMerchDialog
        open={showDeleteDialog}
        onOpenChange={setShowDeleteDialog}
        itemName={deletingItemName}
        onConfirm={handleDeleteConfirm}
        loading={deleting}
        onCloseAutoFocus={focusAfterDelete}
      />
    </>
  )
}
