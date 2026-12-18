'use client'

import { useCallback, useEffect, useState } from 'react'

export type Load<T> = { phase: 'loading' } | { phase: 'error' } | { phase: 'ready'; data: T }

const LOADING = { phase: 'loading' } as const

/**
 * Loads data when the screen mounts and again whenever `read` changes. Wrap `read` in `useCallback` over what it depends on
 * (filters, page): a new one drops the screen back to loading and abandons the request still in flight, so an answer for
 * an older filter never shows. `read` receives the abort signal for its fetch and must return a promise.
 *
 * `reload()` reads again. A list that is showing stays on screen until the new answer replaces it; after a failure it goes
 * back to loading. `setData` patches the loaded data in place (a saved row, an appended page) and does nothing otherwise.
 * Sign-in redirects, parsing and messages belong to `read`; `readResponse` (lib/read-response.ts) covers the usual response.
 */
export function useLoad<T>(read: (signal: AbortSignal) => Promise<T>) {
  const [attempt, setAttempt] = useState(0)
  const [settled, setSettled] = useState<{ read: typeof read; outcome: Exclude<Load<T>, { phase: 'loading' }> } | null>(null)

  useEffect(() => {
    const controller = new AbortController()
    read(controller.signal).then(
      (data) => { if (!controller.signal.aborted) setSettled({ read, outcome: { phase: 'ready', data } }) },
      () => { if (!controller.signal.aborted) setSettled({ read, outcome: { phase: 'error' } }) },
    )
    return () => controller.abort()
  }, [read, attempt])

  const reload = useCallback(() => {
    setSettled((current) => (current?.outcome.phase === 'error' ? null : current))
    setAttempt((value) => value + 1)
  }, [])

  const setData = useCallback((update: (current: T) => T) => {
    setSettled((current) => (current?.read === read && current.outcome.phase === 'ready'
      ? { read, outcome: { phase: 'ready', data: update(current.outcome.data) } }
      : current))
  }, [read])

  const load: Load<T> = settled?.read === read ? settled.outcome : LOADING
  return { load, reload, setData }
}
