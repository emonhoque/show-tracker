'use client'

// Device-local choice between the Passport booklet and the plain list. Not an account setting: it is never sent to the server. Read with
// useSyncExternalStore, like the Shows density choice (lib/hooks/use-show-density.ts).

import { useSyncExternalStore } from 'react'

export const passportViewStorageKey = 'show-tracker-passport-view'
const listeners = new Set<() => void>()
/** Holds the choice for this page session when storage is blocked or full. */
let sessionValue: string | null = null

/** Only the exact value "list" selects the list; anything missing or malformed keeps the booklet. */
export const parsePassportView = (value: string | null | undefined): boolean => value === 'list'

function read(): boolean {
  if (sessionValue !== null) return parsePassportView(sessionValue)
  try { return parsePassportView(window.localStorage.getItem(passportViewStorageKey)) } catch { return false }
}

function subscribe(onChange: () => void) {
  listeners.add(onChange)
  window.addEventListener('storage', onChange)
  return () => { listeners.delete(onChange); window.removeEventListener('storage', onChange) }
}

function write(list: boolean) {
  const value = list ? 'list' : 'booklet'
  try { window.localStorage.setItem(passportViewStorageKey, value); sessionValue = null } catch { sessionValue = value }
  listeners.forEach((listener) => listener())
}

/** `[isList, setList]`; false (the booklet) during server rendering and when nothing valid is saved. */
export function usePassportList() {
  return [useSyncExternalStore(subscribe, read, () => false), write] as const
}
