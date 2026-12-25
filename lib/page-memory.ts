// What the components of one page remember between visits (which Compact rows are open, how many rows are listed).
// The page owns the memory (`useReturnMemory`, lib/navigation-history.ts) and provides it here; a component reads and
// writes it with `useRemembered`. Kept apart from navigation so cards need nothing from the router.

import { createContext, useContext, useEffect, useState } from 'react'

export type PageMemory = Map<string, unknown>

/** Provide a page's memory to the components inside it; without a provider they keep ordinary state. */
export const PageMemoryContext = createContext<PageMemory | null>(null)

/**
 * How this tab left the page around it (components/ReturningPage.tsx): null for a page that is newly opened. `known` is false while the
 * browser takes over what the server drew without knowing it. Without a provider a page reads it itself.
 */
export const LeftAsContext = createContext<{ pageKey: string; left: unknown; known: boolean } | null>(null)

/** `useState` that comes back with Back when the page around it has a memory. `id` must be unique on that page. */
export function useRemembered<T>(id: string, initial: T) {
  return useRememberedIn(useContext(PageMemoryContext), id, initial)
}

/** The same for the page that owns the memory, which stands outside its own provider. */
export function useRememberedIn<T>(memory: PageMemory | null, id: string, initial: T | (() => T)) {
  const [value, setValue] = useState<T>(() => {
    const first = initial instanceof Function ? initial() : initial
    if (!memory?.has(id)) return first
    const kept = memory.get(id)
    // A set is kept as a list (`useReturnMemory`), because the memory is written as JSON.
    return (first instanceof Set && Array.isArray(kept) ? new Set(kept) : kept) as T
  })
  useEffect(() => { memory?.set(id, value) }, [memory, id, value])
  return [value, setValue] as const
}
