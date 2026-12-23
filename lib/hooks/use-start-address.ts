'use client'

import { useSearchParams } from 'next/navigation'

/**
 * Reads the address a page was opened with, for a `useState` starting value. The server has no `window`, so it takes the
 * search params of the request: without them it draws the page's defaults, and the browser throws that page away and
 * draws it again. In the browser the address bar is the truth, because these pages also change it with `replaceState`.
 */
export function useStartAddress() {
  const requested = useSearchParams()
  return () => new URLSearchParams(typeof window === 'undefined' ? requested.toString() : window.location.search)
}
