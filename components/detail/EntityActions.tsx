'use client'

import type { ReactNode } from 'react'
import { MoreHorizontal } from 'lucide-react'
import { ActionButton, IconButton } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import './detail.css'

export interface EntityActionItem {
  label: string
  icon: ReactNode
  onSelect: () => void
  danger?: boolean
  disabled?: boolean
}

/**
 * Splits secondary menu actions when no primary action is shown: promotes the first non-destructive
 * action to the visible button so the menu never becomes the sole control for one choice.
 */
export function splitEntityActions<T extends { danger?: boolean }>(
  hasPrimary: boolean,
  items: ReadonlyArray<T | null | false | undefined>,
  promote = true,
): { promoted: T | null; menuItems: T[] } {
  const all = items.filter(Boolean) as T[]
  const promoted = promote && !hasPrimary && all.length > 0 && !all[0].danger ? all[0] : null
  const menuItems = promoted ? all.slice(1) : all
  return { promoted, menuItems }
}

/**
 * One visible primary action (or promoted non-destructive action) plus a More overflow menu.
 * Renders no menu when nothing remains for it. Beside a menu the visible actions are a group of their own, so when they need a
 * second row they wrap among themselves and the menu stays on the first (AV-15).
 */
export function EntityActions({
  label,
  primary,
  menu,
  promote = true,
}: {
  label: string
  primary?: ReactNode
  /** false keeps every menu action in the overflow menu (administrative actions such as Edit artist). */
  promote?: boolean
  menu: ReadonlyArray<EntityActionItem | null | false | undefined>
}) {
  const { promoted, menuItems } = splitEntityActions(Boolean(primary), menu, promote)
  if (!primary && !promoted && menuItems.length === 0) return null

  const visible = (
    <>
      {primary}
      {promoted && (
        <ActionButton type="button" onClick={promoted.onSelect} disabled={promoted.disabled}>
          {promoted.icon}
          {promoted.label}
        </ActionButton>
      )}
    </>
  )

  return (
    <div className="detail-action-row" role="group" aria-label={label}>
      {(primary || promoted) && menuItems.length > 0 ? <div className="detail-action-main">{visible}</div> : visible}
      {menuItems.length > 0 && (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <IconButton type="button" label={`More ${label.toLowerCase()}`} variant="outline">
              <MoreHorizontal aria-hidden="true" />
            </IconButton>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start">
            {menuItems.map((item) => (
              <DropdownMenuItem
                key={item.label}
                variant={item.danger ? 'destructive' : 'default'}
                disabled={item.disabled}
                onSelect={item.onSelect}
              >
                {item.icon}
                {item.label}
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      )}
    </div>
  )
}
