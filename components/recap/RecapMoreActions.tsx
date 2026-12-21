'use client'

// FT-0347: the Recap hero keeps Play your story and Download artwork as its two actions; the rarely used Copy summary sits
// behind one quiet "More actions" button. Copying itself is unchanged (the page's handler, confirmed by the shared toast).

import { Copy, MoreHorizontal } from 'lucide-react'
import { IconButton } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'

export function RecapMoreActions({ onCopy }: { onCopy: () => void }) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <IconButton label="More actions" size="icon" variant="outline" className="recap-more-actions">
          <MoreHorizontal aria-hidden="true" />
        </IconButton>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start">
        <DropdownMenuItem onClick={onCopy}>
          <Copy aria-hidden="true" />
          Copy summary
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
