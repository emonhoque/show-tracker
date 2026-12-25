'use client'

// FT-0347 (WS-R correction): the Recap hero keeps Play your story and Download artwork as its two actions; Copy summary is one quiet,
// secondary icon button beside them (a menu holding a single item was a click too many). Copying itself is unchanged (the page's
// handler, confirmed by the shared toast). The label names the action for assistive technology; the title is the desktop tooltip.

import { Copy } from 'lucide-react'
import { IconButton } from '@/components/ui/button'

export function RecapMoreActions({ onCopy }: { onCopy: () => void }) {
  return (
    <IconButton label="Copy summary" title="Copy summary" size="icon" variant="outline" className="recap-more-actions" onClick={onCopy}>
      <Copy aria-hidden="true" />
    </IconButton>
  )
}
