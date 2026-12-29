'use client'

import { useId, useRef, useState, type ReactNode } from 'react'
import { ListFilter, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { ChipGroup, FilterChip } from '@/components/ui/chip'

/** One filter that is on: what it says, and how it is taken away. */
export interface ActiveFilter { key: string; label: string; clear: () => void }

/**
 * The one filter control of the administration lists (WS-C, DEC-726): a "Filters" button that shows how many filters
 * are on and opens the groups, so a phone keeps its first screen for the list. The panel stays mounted once opened
 * so a selection is never lost by closing it. It is the Audit Log's pattern, shared. While it is closed, the filters that are on
 * stand under the button by name: a list opened with a filter from another page says what it is narrowed to.
 */
export function AdminFilters({ active, label = 'Filters', children }: {
  active: readonly ActiveFilter[]
  label?: string
  children: ReactNode
}) {
  const [open, setOpen] = useState(false)
  const [opened, setOpened] = useState(false)
  const panel = useId()
  const button = useRef<HTMLButtonElement>(null)
  return (
    <div className="admin-filters">
      <Button ref={button} type="button" variant="outline" className="admin-filters-toggle" aria-expanded={open} aria-controls={panel}
        onClick={() => { setOpen(!open); setOpened(true) }}>
        <ListFilter aria-hidden="true" />{label}{active.length > 0 && <span className="admin-filters-count"><span className="sr-only"> (</span>{active.length}<span className="sr-only"> on)</span></span>}
      </Button>
      <div id={panel} className="admin-filters-panel" hidden={!open}>{opened && children}</div>
      {!open && active.length > 0 && (
        <ChipGroup label="Active filters" className="admin-filters-active">
          {active.map((filter) => (
            // Its chip is gone with the filter, so the keyboard goes on from the button that holds them all.
            <FilterChip key={filter.key} selected aria-label={`Remove the filter ${filter.label}`} onClick={() => { button.current?.focus({ preventScroll: true }); filter.clear() }}>
              {filter.label}<X aria-hidden="true" className="size-3.5" />
            </FilterChip>
          ))}
        </ChipGroup>
      )}
    </div>
  )
}
