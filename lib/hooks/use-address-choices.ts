'use client'

import { useEffect, useRef } from 'react'
import { useSearchParams } from 'next/navigation'

/**
 * Keeps a page's own choices (a tab, a year) in its address, so a reload or a shared link opens what was on screen (DR-472). A choice
 * that is the page's default is left out (null). The address is replaced, never pushed: Back leaves the page as before. When something
 * else changes the address of the open page, a link to it for example, `onAddress` is asked to follow. Starting values come from
 * `useStartAddress`.
 */
export function useAddressChoices(choices: Readonly<Record<string, string | null>>, onAddress: (address: URLSearchParams) => void) {
  // Only says when to look: the address bar itself is the truth.
  const changed = useSearchParams()
  const known = useRef<string | null>(null)
  const follow = useRef(onAddress)
  useEffect(() => { follow.current = onAddress })
  const wanted = JSON.stringify(choices)
  useEffect(() => {
    const now = window.location.search
    if (known.current !== null && known.current !== now) {
      known.current = now
      follow.current(new URLSearchParams(now))
      return
    }
    const address = new URLSearchParams(now)
    for (const [name, value] of Object.entries(JSON.parse(wanted) as Record<string, string | null>)) {
      if (value === null) address.delete(name)
      else address.set(name, value)
    }
    const text = address.toString()
    const next = text ? `?${text}` : ''
    if (next !== now) window.history.replaceState(null, '', `${window.location.pathname}${next}${window.location.hash}`)
    known.current = window.location.search
  }, [wanted, changed])
}
