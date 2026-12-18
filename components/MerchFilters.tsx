'use client'

import { useId, useState, type ReactNode } from 'react'
import { Palette, SlidersHorizontal, Star, Ticket } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { ChipGroup, FilterChip } from '@/components/ui/chip'
import { SearchField } from '@/components/ui/search-field'
import { NativeSelect } from '@/components/ui/select'
import { isPriceSort, MERCH_CATEGORIES, MERCH_SORTS, type MerchSort } from '@/lib/merch'
import './merch.css'

interface MerchFiltersProps {
  search: string
  selectedCategory: string
  selectedArtist: string
  signedOnly: boolean
  customOnly: boolean
  showLinkedOnly: boolean
  availableCategories: string[]
  categoryCounts: Record<string, number>
  availableArtists: string[]
  hasSigned: boolean
  hasCustom: boolean
  hasShowLinked: boolean
  filteredCount: number
  totalCount: number
  sort: MerchSort
  /** Whether any item has a price, so a price sort means something. */
  hasPrices: boolean
  /** Whether prices are revealed; price sorts are offered only then (DEC-012). */
  pricesRevealed: boolean
  onSortChange: (sort: MerchSort) => void
  onSearchChange: (value: string) => void
  onCategoryChange: (category: string) => void
  onArtistChange: (artist: string) => void
  onSignedToggle: (signed: boolean) => void
  onCustomToggle: (custom: boolean) => void
  onShowLinkedToggle: (linked: boolean) => void
  onClearAll: () => void
  /** Toolbar actions (Add Item, Reveal/Hide), rendered at the toolbar's trailing edge. */
  actions?: ReactNode
}

/**
 * One compact toolbar built from the shared controls: the canonical
 * SearchField, category and flag FilterChips, a NativeSelect for artists, the
 * live result count with a sort control, and the page's actions. Search matches instantly against
 * the already-loaded collection (the page owns the filtering). Under 760px
 * the secondary filters collapse behind one Filters button.
 */
export function MerchFilters({
  search,
  selectedCategory,
  selectedArtist,
  signedOnly,
  customOnly,
  showLinkedOnly,
  availableCategories,
  categoryCounts,
  availableArtists,
  hasSigned,
  hasCustom,
  hasShowLinked,
  filteredCount,
  totalCount,
  sort,
  hasPrices,
  pricesRevealed,
  onSortChange,
  onSearchChange,
  onCategoryChange,
  onArtistChange,
  onSignedToggle,
  onCustomToggle,
  onShowLinkedToggle,
  onClearAll,
  actions,
}: MerchFiltersProps) {
  const [fieldsOpen, setFieldsOpen] = useState(false)
  const fieldsId = useId()

  const hasActiveFilters =
    search.trim() !== '' || selectedCategory !== '' || selectedArtist !== '' || signedOnly || customOnly || showLinkedOnly
  // Count only what's inside the collapsible group, since the categories are always visible.
  const hiddenFilterCount = [selectedArtist !== '', signedOnly, customOnly, showLinkedOnly].filter(Boolean).length
  const hasSecondaryFilters = availableArtists.length > 0 || hasSigned || hasCustom || hasShowLinked

  return (
    <section className="merch-toolbar" aria-label="Merch filters">
      <SearchField
        value={search}
        onValueChange={onSearchChange}
        label="Search merchandise"
        placeholder="Search name, artist, show or notes"
        wrapperClassName="merch-search"
      />

      <div className="merch-actions">
        {hasSecondaryFilters && (
          <Button
            type="button"
            variant="outline"
            className="merch-filters-toggle"
            aria-expanded={fieldsOpen}
            aria-controls={fieldsId}
            onClick={() => setFieldsOpen((o) => !o)}
          >
            <SlidersHorizontal aria-hidden="true" />
            Filters
            {hiddenFilterCount > 0 && (
              <Badge variant="primary" className="rounded-full" aria-label={`${hiddenFilterCount} active`}>
                {hiddenFilterCount}
              </Badge>
            )}
          </Button>
        )}
        {actions}
      </div>

      <ChipGroup label="Category" scroll className="merch-categories">
        <FilterChip selected={selectedCategory === ''} count={totalCount} onClick={() => onCategoryChange('')}>
          All
        </FilterChip>
        {MERCH_CATEGORIES.filter((cat) => availableCategories.includes(cat.value)).map((cat) => (
          <FilterChip
            key={cat.value}
            selected={selectedCategory === cat.value}
            count={categoryCounts[cat.value] ?? 0}
            onClick={() => onCategoryChange(cat.value)}
          >
            {cat.label}
          </FilterChip>
        ))}
      </ChipGroup>

      <div id={fieldsId} className="merch-fields" data-open={fieldsOpen}>
        {availableArtists.length > 0 && (
          <NativeSelect
            aria-label="Artist"
            value={selectedArtist}
            onChange={(e) => onArtistChange(e.target.value)}
            wrapperClassName="merch-select"
          >
            <option value="">All artists</option>
            {availableArtists.map((artist) => (
              <option key={artist} value={artist}>
                {artist}
              </option>
            ))}
          </NativeSelect>
        )}
        {hasSigned && (
          <FilterChip selected={signedOnly} icon={<Star aria-hidden="true" />} onClick={() => onSignedToggle(!signedOnly)}>
            Signed
          </FilterChip>
        )}
        {hasCustom && (
          <FilterChip selected={customOnly} icon={<Palette aria-hidden="true" />} onClick={() => onCustomToggle(!customOnly)}>
            Custom
          </FilterChip>
        )}
        {hasShowLinked && (
          <FilterChip selected={showLinkedOnly} icon={<Ticket aria-hidden="true" />} onClick={() => onShowLinkedToggle(!showLinkedOnly)}>
            Linked to show
          </FilterChip>
        )}
      </div>

      <div className="merch-count" aria-live="polite">
        <span>
          {hasActiveFilters
            ? `${filteredCount} of ${totalCount} item${totalCount !== 1 ? 's' : ''}`
            : `${totalCount} item${totalCount !== 1 ? 's' : ''}`}
        </span>
        {hasActiveFilters && (
          <Button type="button" variant="ghost" size="sm" className="text-primary" onClick={onClearAll}>
            Clear filters
          </Button>
        )}
        <NativeSelect
          aria-label="Sort by"
          value={sort}
          onChange={(e) => onSortChange(e.target.value as MerchSort)}
          wrapperClassName="merch-sort"
        >
          {MERCH_SORTS.filter((option) => hasPrices || !isPriceSort(option.value)).map((option) => (
            // A price order would show how concealed amounts compare, so it waits for Reveal (DEC-012).
            <option key={option.value} value={option.value} disabled={isPriceSort(option.value) && !pricesRevealed}>
              {option.label}{isPriceSort(option.value) && !pricesRevealed ? ' (reveal prices)' : ''}
            </option>
          ))}
        </NativeSelect>
      </div>
    </section>
  )
}
