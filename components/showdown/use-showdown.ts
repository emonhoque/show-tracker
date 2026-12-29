import { useCallback, useRef, useState } from 'react'
import { readState, storedCategory, type CategoryState, type ShowdownCategory, type ShowdownState } from '@/lib/showdown/state'

const URL = '/api/profile/showdown'

/**
 * The member's own Showdown answers (FT-0394): read the first time they are asked for, kept in the page while the editor is open, and saved after
 * every answer, one save after another. Nothing can be answered before the earlier answers are here, so they are never written over by none.
 */
export function useShowdown() {
  const [states, setStates] = useState<ShowdownState | null>(null)
  const [problem, setProblem] = useState<'load' | 'save' | null>(null)
  const queue = useRef(Promise.resolve())

  const load = useCallback(async () => {
    setProblem(null)
    try {
      const response = await fetch(URL, { cache: 'no-store' })
      if (!response.ok) throw new Error('load')
      setStates(readState((await response.json() as { saved?: unknown }).saved))
    } catch {
      setProblem('load')
    }
  }, [])

  const change = useCallback((category: ShowdownCategory, next: CategoryState) => {
    setStates((current) => ({ ...current, [category]: next }))
    queue.current = queue.current.then(async () => {
      const response = await fetch(URL, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ category, state: storedCategory(next) }) })
      if (!response.ok) throw new Error('save')
      setProblem(null)
    }).catch(() => setProblem('save'))
  }, [])

  return { states, problem, load, change }
}
