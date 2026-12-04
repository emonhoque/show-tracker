'use client'

import { ShoppingBag, SearchX } from 'lucide-react'
import { EmptyState } from '@/components/ui/state-panel'

interface MerchEmptyStateProps {
  onAddItem?: () => void
  /** Set when the collection has items but the active filters match none. */
  filtered?: boolean
  onClearFilters?: () => void
}

export function MerchEmptyState({ onAddItem, filtered = false, onClearFilters }: MerchEmptyStateProps) {
  if (filtered) {
    return (
      <EmptyState
        icon={SearchX}
        title="No items match"
        description="Try a different search, category or artist, or clear the filters to see your whole collection."
        secondaryLabel={onClearFilters ? 'Clear filters' : undefined}
        onSecondary={onClearFilters}
      />
    )
  }

  return (
    <EmptyState
      icon={ShoppingBag}
      title="No merch items yet"
      description="Start tracking your concert merch collection by adding your first item."
      actionLabel={onAddItem ? 'Add First Item' : undefined}
      onAction={onAddItem}
    />
  )
}
