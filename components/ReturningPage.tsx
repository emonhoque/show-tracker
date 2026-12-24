'use client'

import { Fragment, useMemo, useState, type ReactNode } from 'react'
import { useIsClient } from '@/lib/hooks/browser-state'
import { cameBackHere, listState } from '@/lib/navigation-history'
import { LeftAsContext } from '@/lib/page-memory'

/**
 * Around a page whose own state comes back with Back and which the server may have drawn (`useOpensDrawn`). The server knows nothing of
 * how this tab left the page, so after a full load that returns here the browser first takes over exactly what was drawn, and then draws
 * the page once more as it was left. In every other case the page is drawn once. (PageContent.tsx does the same for a page whose
 * components, not the page itself, remember.)
 */
export function ReturningPage({ pageKey, children }: { pageKey: string; children: ReactNode }) {
  const client = useIsClient()
  const [left] = useState(() => (typeof window === 'undefined' ? null : listState.take(pageKey, cameBackHere())))
  const known = left === null || client
  const value = useMemo(() => ({ pageKey, left: known ? left : null, known }), [pageKey, left, known])
  return (
    <LeftAsContext value={value}>
      <Fragment key={left !== null && client ? 'returned' : 'opened'}>{children}</Fragment>
    </LeftAsContext>
  )
}
