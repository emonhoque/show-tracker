'use client'

// Device-local sort choice for the merchandise page (FT-0114). Same pattern as use-show-density.ts: not an account
// setting, never sent to the server, read with useSyncExternalStore so the saved value is used from the first client
// render and other tabs follow it. Anything missing or not one of the known sorts means newest added. A saved price
// order is only a preference: the page applies it while prices are revealed (DEC-012), so storing it shows nothing.

import { useSyncExternalStore } from 'react'
import { MERCH_SORT_KEY } from '@/lib/device-choices'
import { MERCH_SORTS, type MerchSort } from '@/lib/merch'

export const merchSortStorageKey = MERCH_SORT_KEY
const listeners = new Set<() => void>()
// Holds the choice for this page session when storage is blocked or full.
let sessionValue: string | null = null

export function parseMerchSort(value: string | null | undefined): MerchSort {
  return MERCH_SORTS.find((sort) => sort.value === value)?.value ?? 'newest'
}

function read(): MerchSort {
  if (sessionValue !== null) return parseMerchSort(sessionValue)
  try {
    return parseMerchSort(window.localStorage.getItem(merchSortStorageKey))
  } catch {
    return 'newest'
  }
}

function subscribe(onChange: () => void) {
  listeners.add(onChange)
  window.addEventListener('storage', onChange)
  return () => {
    listeners.delete(onChange)
    window.removeEventListener('storage', onChange)
  }
}

function write(sort: MerchSort) {
  try {
    window.localStorage.setItem(merchSortStorageKey, sort)
    sessionValue = null
  } catch {
    sessionValue = sort
  }
  listeners.forEach((listener) => listener())
}

/** `[sort, setSort]`; newest added during server rendering and when nothing valid is saved. */
export function useMerchSort() {
  return [useSyncExternalStore(subscribe, read, () => 'newest' as MerchSort), write] as const
}
