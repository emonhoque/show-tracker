// What the components of one page remember between visits (which Compact rows are open, how many rows are listed).
// The page owns the memory (`useReturnMemory`, lib/navigation-history.ts) and provides it here; a component reads and
// writes it with `useRemembered`. Kept apart from navigation so cards need nothing from the router.

import { createContext, useContext, useEffect, useState } from 'react'

export type PageMemory = Map<string, unknown>

/** Provide a page's memory to the components inside it; without a provider they keep ordinary state. */
export const PageMemoryContext = createContext<PageMemory | null>(null)

/** `useState` that comes back with Back when the page around it has a memory. `id` must be unique on that page. */
export function useRemembered<T>(id: string, initial: T) {
  return useRememberedIn(useContext(PageMemoryContext), id, initial)
}

/** The same for the page that owns the memory, which stands outside its own provider. */
export function useRememberedIn<T>(memory: PageMemory | null, id: string, initial: T | (() => T)) {
  const [value, setValue] = useState<T>(() => (memory?.has(id) ? memory.get(id) as T : initial instanceof Function ? initial() : initial))
  useEffect(() => { memory?.set(id, value) }, [memory, id, value])
  return [value, setValue] as const
}
