'use client'

// Device-local Detailed/Compact choice for the Shows page (MAINT-03, DEC-106). Not an account setting: it is
// never sent to the server or stored in the database. Read with useSyncExternalStore, so the value is the saved
// one from the first client render (no effect, no state copied from storage after mount) and other tabs follow it.

import { useSyncExternalStore } from 'react'
import { SHOW_DENSITY_KEY } from '@/lib/device-choices'

export const showDensityStorageKey = SHOW_DENSITY_KEY
const listeners = new Set<() => void>()
// Holds the choice for this page session when storage is blocked or full.
let sessionValue: string | null = null

/** Only the exact value "compact" selects Compact; anything missing or malformed keeps the Detailed default. */
export function parseShowDensity(value: string | null | undefined): boolean {
  return value === 'compact'
}

function read(): boolean {
  if (sessionValue !== null) return parseShowDensity(sessionValue)
  try {
    return parseShowDensity(window.localStorage.getItem(showDensityStorageKey))
  } catch {
    return false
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

function write(compact: boolean) {
  const value = compact ? 'compact' : 'detailed'
  try {
    window.localStorage.setItem(showDensityStorageKey, value)
    sessionValue = null
  } catch {
    sessionValue = value
  }
  listeners.forEach((listener) => listener())
}

/** `[isCompact, setCompact]`; false (Detailed) during server rendering and when nothing valid is saved. */
export function useShowDensity() {
  return [useSyncExternalStore(subscribe, read, () => false), write] as const
}
