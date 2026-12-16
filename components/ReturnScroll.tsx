'use client'

import { useReturnedScroll, useReturnMemory } from '@/lib/navigation-history'

/**
 * Restores the scroll position of a server-rendered or self-loading view when the member returns to it with Back.
 * Render it outside any Suspense boundary of that view, so it is there in the first pass.
 */
export function ReturnScroll({ pageKey }: { pageKey: string }) {
  useReturnedScroll(useReturnMemory(pageKey))
  return null
}
