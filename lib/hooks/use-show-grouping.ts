'use client'

// Device-local "Group related shows" choice for the Shows page (Phase 5C, DEC-130). Same pattern as
// use-show-density.ts: not an account setting, never sent to the server, read with useSyncExternalStore so the saved
// value is used from the first client render. Unlike density the default is ON: anything other than the exact
// value "off" (missing, malformed, storage blocked) groups.

import { useSyncExternalStore } from 'react'
import { SHOW_GROUPING_KEY } from '@/lib/device-choices'

export const showGroupingStorageKey = SHOW_GROUPING_KEY
const listeners = new Set<() => void>()
// Holds the choice for this page session when storage is blocked or full.
let sessionValue: string | null = null

export function parseShowGrouping(value: string | null | undefined): boolean {
  return value !== 'off'
}

function read(): boolean {
  if (sessionValue !== null) return parseShowGrouping(sessionValue)
  try {
    return parseShowGrouping(window.localStorage.getItem(showGroupingStorageKey))
  } catch {
    return true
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

function write(grouped: boolean) {
  const value = grouped ? 'on' : 'off'
  try {
    window.localStorage.setItem(showGroupingStorageKey, value)
    sessionValue = null
  } catch {
    sessionValue = value
  }
  listeners.forEach((listener) => listener())
}

/** `[isGrouped, setGrouped]`; true (grouped) during server rendering and when nothing valid is saved. */
export function useShowGrouping() {
  return [useSyncExternalStore(subscribe, read, () => true), write] as const
}
