'use client'

import { usePathname, useSearchParams } from 'next/navigation'

/**
 * Reads the address a page was opened with, for a `useState` starting value. The server has no `window`, so it takes the
 * search params of the request: without them it draws the page's defaults, and the browser throws that page away and
 * draws it again. In the browser the address bar is the truth, because these pages also change it with `replaceState`.
 * Except while a link to the page is being followed: the page is drawn before the address bar changes, which then still holds the
 * page before it. A list opened from another page would start without the filters its link asks for.
 */
export function useStartAddress() {
  const requested = useSearchParams()
  const path = usePathname()
  return () => new URLSearchParams(typeof window === 'undefined' || window.location.pathname !== path ? requested.toString() : window.location.search)
}
