'use client'

import { useState, useEffect, useCallback, useMemo } from 'react'
import { useRouter } from 'next/navigation'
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
import { FinancialPrivacyProvider, PrivacyToggle } from '@/components/FinancialPrivacy'
import { Plus } from 'lucide-react'
import { MerchItem, MerchStats } from '@/lib/types'
import { useIsClient } from '@/lib/hooks/browser-state'
import { getCategoryLabel } from '@/lib/merch'
import { matchesSearch } from '@/lib/search'

interface Profile {
  display_name: string
}

export default function MerchPage() {
  // Prices and spending totals are concealed by default on every visit; the
  // provider's state is created fresh with the page and never persisted.
  return (
    <FinancialPrivacyProvider>
      <MerchContent />
    </FinancialPrivacyProvider>
  )
}

function MerchContent() {
  const mounted = useIsClient()
  const [profile, setProfile] = useState<Profile | null>(null)
  const [allItems, setAllItems] = useState<MerchItem[]>([])
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [stats, setStats] = useState<MerchStats | null>(null)
  const [statsLoading, setStatsLoading] = useState(false)

  // Filters
  const [search, setSearch] = useState('')
  const [selectedCategory, setSelectedCategory] = useState('')
  const [selectedArtist, setSelectedArtist] = useState('')
  const [signedOnly, setSignedOnly] = useState(false)
  const [customOnly, setCustomOnly] = useState(false)
  const [showLinkedOnly, setShowLinkedOnly] = useState(false)

  // Modals
  const [showAddModal, setShowAddModal] = useState(false)
  const [showEditModal, setShowEditModal] = useState(false)
  const [editingItem, setEditingItem] = useState<MerchItem | null>(null)
  const [showDeleteDialog, setShowDeleteDialog] = useState(false)
  const [deletingItemId, setDeletingItemId] = useState<string | null>(null)
  const [deletingItemName, setDeletingItemName] = useState('')
  const [deleting, setDeleting] = useState(false)

  const router = useRouter()
  const { showToast } = useToast()

  useEffect(() => {
    let cancelled = false
    fetch('/api/profile')
      .then((res) => {
        if (res.status === 401) {
          router.push('/auth/login')
          return null
        }
        return res.ok ? res.json() : null
      })
      .then((data) => {
        if (!cancelled && data) setProfile(data)
      })
      .catch((err) => console.error('Failed to load profile:', err))
    return () => {
      cancelled = true
    }
  }, [router])

  const fetchMerch = useCallback(async () => {
    if (!profile) return
    setLoading(true)
    setError(null)

    try {
      const res = await fetch('/api/merch')
      if (!res.ok) throw new Error('Failed to load merch')

      const data = await res.json()
      setAllItems(data.items || [])
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load merch')
    } finally {
      setLoading(false)
    }
  }, [profile])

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
    return filtered
  }, [allItems, search, selectedCategory, selectedArtist, signedOnly, customOnly, showLinkedOnly])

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
    if (!profile) return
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
  }, [profile])

  useEffect(() => {
    if (profile) {
      queueMicrotask(() => {
        fetchMerch()
        fetchStats()
      })
    }
  }, [profile, fetchMerch, fetchStats])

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
      if (!res.ok) throw new Error('Failed to delete item')

      showToast({ title: 'Item deleted', type: 'success' })
      setShowDeleteDialog(false)
      setDeletingItemId(null)
      fetchMerch()
      fetchStats()
    } catch {
      showToast({ title: 'Error', description: 'Failed to delete item', type: 'error' })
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

  if (!mounted || !profile) return null

  const hasCollection = allItems.length > 0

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
            onCategoryChange={setSelectedCategory}
            onArtistChange={setSelectedArtist}
            onSignedToggle={setSignedOnly}
            onCustomToggle={setCustomOnly}
            onShowLinkedToggle={setShowLinkedOnly}
            onClearAll={clearAllFilters}
            actions={
              <>
                <PrivacyToggle subject="merch prices" />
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
