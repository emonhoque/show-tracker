'use client'

import { useState, useEffect, useCallback, useMemo } from 'react'
import { useOwnProfile } from '@/lib/hooks/use-own-profile'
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
import { Spinner } from '@/components/ui/spinner'
import { FinancialPrivacyProvider, PrivacyToggle, useFinancialPrivacy } from '@/components/FinancialPrivacy'
import { Plus } from 'lucide-react'
import { MerchItem, MerchStats } from '@/lib/types'
import { useIsClient } from '@/lib/hooks/browser-state'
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
    <FinancialPrivacyProvider followPreference>
      <MerchContent />
    </FinancialPrivacyProvider>
  )
}

function MerchContent() {
  const mounted = useIsClient()
  const { profile, loadFailed: profileFailed, retry: retryProfile } = useOwnProfile<Profile>()
  const [allItems, setAllItems] = useState<MerchItem[]>([])
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [stats, setStats] = useState<MerchStats | null>(null)
  // Starts loading so the first paint holds the statistics row's place (an empty first paint, then the row, shifted the page).
  const [statsLoading, setStatsLoading] = useState(true)

  // Filters
  const [search, setSearch] = useState('')
  const [selectedCategory, setSelectedCategory] = useState('')
  const [selectedArtist, setSelectedArtist] = useState('')
  const [signedOnly, setSignedOnly] = useState(false)
  const [customOnly, setCustomOnly] = useState(false)
  const [showLinkedOnly, setShowLinkedOnly] = useState(false)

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

  const fetchMerch = useCallback(async () => {
    setLoading(true)
    setError(null)

    try {
      const res = await fetch('/api/merch')
      if (!res.ok) throw new Error('Your collection could not be loaded.')

      const data = await res.json()
      setAllItems(data.items || [])
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Your collection could not be loaded.')
    } finally {
      setLoading(false)
    }
  }, [])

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

  const fetchStats = useCallback(async () => {
    setStatsLoading(true)

    try {
      const res = await fetch('/api/merch/stats')
      if (res.ok) {
        const data = await res.json()
        setStats(data)
      }
    } catch {
      // Stats are non-critical, don't show error
    } finally {
      setStatsLoading(false)
    }
  }, [])

  // Loaded alongside the profile, not after it: the routes verify the session themselves (P9-27).
  useEffect(() => {
    queueMicrotask(() => {
      fetchMerch()
      fetchStats()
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

  const handleDeleteConfirm = async () => {
    if (!deletingItemId) return
    setDeleting(true)

    try {
      const res = await fetch(`/api/merch/${deletingItemId}`, { method: 'DELETE' })
      if (!res.ok) throw new Error('Could not delete item')

      showToast({ title: 'Item deleted', type: 'success' })
      setShowDeleteDialog(false)
      setDeletingItemId(null)
      fetchMerch()
      fetchStats()
    } catch {
      showToast({ title: 'Delete failed', description: 'Could not delete the item.', type: 'error' })
    } finally {
      setDeleting(false)
    }
  }

  const handleItemAdded = () => {
    fetchMerch()
    fetchStats()
  }

  const handleItemUpdated = () => {
    fetchMerch()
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

  if (profileFailed) return <ProfileLoadError onRetry={retryProfile} />

  if (!mounted || !profile) {
    return (
      <ProfileShell title="Merch">
        <div className="grid min-h-dvh content-start justify-items-center py-24" role="status">
          <div className="text-center">
            <Spinner size="lg" className="mx-auto" />
            <p className="mt-2 text-muted-foreground">Loading…</p>
          </div>
        </div>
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
        <div className="merch-layout">
          <MerchStatsBar stats={stats} loading={statsLoading} />

          <MerchFilters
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
                <ActionButton type="button" variant="default" onClick={() => setShowAddModal(true)}>
                  <Plus aria-hidden="true" />
                  Add Item
                </ActionButton>
              </>
            }
          />

          {loading ? (
            <div className="merch-grid" aria-hidden="true">
              {Array.from({ length: 8 }).map((_, i) => (
                <MerchCardSkeleton key={i} />
              ))}
            </div>
          ) : error ? (
            <MerchErrorState error={error} onRetry={fetchMerch} />
          ) : items.length === 0 ? (
            <MerchEmptyState
              onAddItem={() => setShowAddModal(true)}
              filtered={hasCollection}
              onClearFilters={clearAllFilters}
            />
          ) : (
            <div className="merch-grid">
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
      />
    </>
  )
}
