'use client'

import { useId, useState, type ReactNode } from 'react'
import { ListFilter } from 'lucide-react'
import { Button } from '@/components/ui/button'

/**
 * The one filter control of the administration lists (WS-C, DEC-726): a "Filters" button that shows how many filters
 * are on and opens the groups, so a phone keeps its first screen for the list. The panel stays mounted once opened
 * so a selection is never lost by closing it. It is the Audit Log's pattern, shared.
 */
export function AdminFilters({ active, label = 'Filters', children }: {
  active: number
  label?: string
  children: ReactNode
}) {
  const [open, setOpen] = useState(false)
  const [opened, setOpened] = useState(false)
  const panel = useId()
  return (
    <div className="admin-filters">
      <Button type="button" variant="outline" className="admin-filters-toggle" aria-expanded={open} aria-controls={panel}
        onClick={() => { setOpen(!open); setOpened(true) }}>
        <ListFilter aria-hidden="true" />{label}{active > 0 && <span className="admin-filters-count"><span className="sr-only"> (</span>{active}<span className="sr-only"> on)</span></span>}
      </Button>
      <div id={panel} className="admin-filters-panel" hidden={!open}>{opened && children}</div>
    </div>
  )
}
