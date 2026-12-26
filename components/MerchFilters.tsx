'use client'

import { useState, type ReactNode } from 'react'
import { Globe, Palette, Search, SlidersHorizontal, Sparkles, Star, Ticket, X } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button, IconButton } from '@/components/ui/button'
import { ChipGroup, FilterChip } from '@/components/ui/chip'
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Field } from '@/components/ui/form'
import { SearchField } from '@/components/ui/search-field'
import { NativeSelect } from '@/components/ui/select'
import { isPriceSort, MERCH_CATEGORIES, MERCH_SORTS, type MerchSort } from '@/lib/merch'
import type { MerchItem } from '@/lib/types'
import './merch.css'

/** The yes or no filters, in the order of the dialog. Each is offered only when some item answers yes. */
export const MERCH_FLAGS = [
  { id: 'signed', label: 'Signed', Icon: Star, has: (item: MerchItem) => item.is_signed },
  { id: 'limited', label: 'Limited', Icon: Sparkles, has: (item: MerchItem) => item.is_limited_edition },
  { id: 'custom', label: 'Custom', Icon: Palette, has: (item: MerchItem) => item.is_custom },
  { id: 'linked', label: 'Linked to a show', Icon: Ticket, has: (item: MerchItem) => Boolean(item.show_id) },
  { id: 'online', label: 'Bought online', Icon: Globe, has: (item: MerchItem) => item.purchase_source === 'online' },
] as const
export type MerchFlag = (typeof MERCH_FLAGS)[number]['id']

export interface MerchFilterState {
  category: string
  flags: readonly MerchFlag[]
}

export const merchFilterCount = ({ category, flags }: MerchFilterState) => (category ? 1 : 0) + flags.length
export const passesMerchFilters = (item: MerchItem, { category, flags }: MerchFilterState) =>
  (!category || item.category === category) && MERCH_FLAGS.every(({ id, has }) => !flags.includes(id) || has(item))

/**
 * The page's one toolbar: what the collection holds and what it cost at the start, then search, filters and Add. Search and filters are
 * closed until asked for, so the photographs begin on the first screen.
 */
export function MerchToolbar({ summary, search, onSearchChange, filterCount, onOpenFilters, empty = false, actions }: {
  summary: ReactNode
  search: string
  onSearchChange: (value: string) => void
  filterCount: number
  onOpenFilters: () => void
  /** Nothing to search or filter. */
  empty?: boolean
  actions?: ReactNode
}) {
  // 'asked' takes the focus into the field; a search that came back with the page ('kept') leaves it where it was.
  const [field, setField] = useState<'closed' | 'asked' | 'kept'>(search ? 'kept' : 'closed')
  const searching = field !== 'closed' || search !== ''
  const type = (value: string) => {
    if (field === 'closed') setField('kept')
    onSearchChange(value)
  }
  const toggle = () => {
    setField(searching ? 'closed' : 'asked')
    if (searching) onSearchChange('')
  }
  return (
    <section className="merch-toolbar" aria-label="Your collection">
      <div className="merch-summary">{summary}</div>
      {!empty && (
        <div className="merch-tools">
          <IconButton type="button" label={searching ? 'Close search' : 'Search'} aria-expanded={searching} aria-controls="merch-search"
            onClick={toggle}>
            {searching ? <X aria-hidden="true" /> : <Search aria-hidden="true" />}
          </IconButton>
          <IconButton type="button" label={filterCount ? `Filter and sort, ${filterCount} on` : 'Filter and sort'} aria-haspopup="dialog" className="relative" onClick={onOpenFilters}>
            <SlidersHorizontal aria-hidden="true" />
            {filterCount > 0 && <Badge variant="primary" aria-hidden="true" className="merch-tool-count">{filterCount}</Badge>}
          </IconButton>
          {actions}
        </div>
      )}
      {searching && (
        <SearchField id="merch-search" value={search} onValueChange={type} label="Search merchandise" autoFocus={field === 'asked'}
          placeholder="Search name, artist, show or notes" wrapperClassName="merch-search" />
      )}
    </section>
  )
}

/** Categories, the yes or no filters and the order, over the whole collection. Every choice applies at once behind the dialog. */
export function MerchFilterDialog({ open, onOpenChange, items, matching, filters, onChange, sort, onSortChange, pricesRevealed }: {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** The whole collection: what the choices count. */
  items: readonly MerchItem[]
  /** How many items are left with these choices. */
  matching: number
  filters: MerchFilterState
  onChange: (filters: MerchFilterState) => void
  sort: MerchSort
  onSortChange: (sort: MerchSort) => void
  /** Price orders are offered only while prices are revealed (DEC-012). */
  pricesRevealed: boolean
}) {
  const count = (test: (item: MerchItem) => boolean) => items.filter(test).length
  const categories = MERCH_CATEGORIES.map((category) => ({ ...category, count: count((item) => item.category === category.value) })).filter((category) => category.count)
  const flags = MERCH_FLAGS.map((flag) => ({ ...flag, count: count(flag.has) })).filter((flag) => flag.count || filters.flags.includes(flag.id))
  // Whether any item has a price, so a price order means something.
  const priced = items.some((item) => (item.purchase_price_minor ?? 0) > 0)
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent size="form">
        <DialogHeader>
          <DialogTitle>Filter and sort</DialogTitle>
          <DialogDescription className="sr-only">Choose which items are shown, and their order.</DialogDescription>
        </DialogHeader>
        <DialogBody>
          <div className="merch-filter-group">
            <h3>Category</h3>
            <ChipGroup label="Category">
              <FilterChip selected={filters.category === ''} count={items.length} onClick={() => onChange({ ...filters, category: '' })}>All</FilterChip>
              {categories.map(({ value, label, count: number }) => (
                <FilterChip key={value} selected={filters.category === value} count={number} onClick={() => onChange({ ...filters, category: value })}>{label}</FilterChip>
              ))}
            </ChipGroup>
          </div>
          {flags.length > 0 && (
            <div className="merch-filter-group">
              <h3>Only show</h3>
              <ChipGroup label="Only show">
                {flags.map(({ id, label, Icon, count: number }) => {
                  const on = filters.flags.includes(id)
                  return (
                    <FilterChip key={id} selected={on} count={number} icon={<Icon aria-hidden="true" />}
                      onClick={() => onChange({ ...filters, flags: on ? filters.flags.filter((flag) => flag !== id) : [...filters.flags, id] })}>{label}</FilterChip>
                  )
                })}
              </ChipGroup>
            </div>
          )}
          <Field label="Sort by">
            <NativeSelect value={sort} onChange={(event) => onSortChange(event.target.value as MerchSort)}>
              {MERCH_SORTS.filter((option) => priced || !isPriceSort(option.value)).map((option) => (
                // A price order would show how concealed amounts compare, so it waits for Reveal (DEC-012).
                <option key={option.value} value={option.value} disabled={isPriceSort(option.value) && !pricesRevealed}>
                  {option.label}{isPriceSort(option.value) && !pricesRevealed ? ' (reveal prices)' : ''}
                </option>
              ))}
            </NativeSelect>
          </Field>
        </DialogBody>
        <DialogFooter>
          <Button type="button" variant="outline" disabled={merchFilterCount(filters) === 0} onClick={() => onChange({ category: '', flags: [] })}>Clear filters</Button>
          <Button type="button" onClick={() => onOpenChange(false)}>Show {matching} {matching === 1 ? 'item' : 'items'}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
