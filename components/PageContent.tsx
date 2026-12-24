'use client'

import { useState, type ReactNode } from 'react'
import { useIsClient } from '@/lib/hooks/browser-state'
import { PageMemoryContext, type PageMemory } from '@/lib/page-memory'

/**
 * The content of a page that remembers (`useReturnMemory`), which the server may have drawn already (`useOpensDrawn`). The server knows
 * nothing of what this tab remembers, so the browser first takes over exactly what was drawn, and then draws it once more with the
 * memory, only where there is one: a page come back to through a full load.
 */
export function PageContent({ memory, className, children }: { memory: PageMemory; className: string; children: ReactNode }) {
  const client = useIsClient()
  const [returned] = useState(memory.size > 0)
  const [nothing] = useState<PageMemory>(() => new Map())
  return (
    <PageMemoryContext value={returned && !client ? nothing : memory}>
      <div key={returned && client ? 'returned' : 'opened'} className={className}>{children}</div>
    </PageMemoryContext>
  )
}
