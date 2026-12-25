'use client'

import { useCallback, useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import { answerKeeper, useFirstAnswer } from '@/lib/page-answers'

export type PageLoad<T> = { phase: 'loading' } | { phase: 'ready'; data: T } | { phase: 'missing' } | { phase: 'error' }

/**
 * The one read a detail page stands on: the answer that came with the page or that this tab kept (lib/page-answers.tsx), else a
 * request when the page has opened. A 401 goes to sign in and a 404 is `missing`. `reload` reads again behind what is shown;
 * `retry` starts over after a failure; `setData` patches what is shown. `saved`: the offline copy, which is never read again.
 */
export function usePageLoad<T>(url: string, { subject, saved }: { subject: string; saved?: T }) {
  const router = useRouter()
  const first = useFirstAnswer<T>(saved ? null : url)
  const [state, setState] = useState<PageLoad<T>>(() => {
    const data = saved ?? first?.data
    return data ? { phase: 'ready', data } : { phase: 'loading' }
  })
  const [attempt, setAttempt] = useState(0)

  const load = useCallback(async (signal: AbortSignal, quiet: boolean) => {
    const keep = answerKeeper(url)
    try {
      const response = await fetch(url, { headers: { 'Cache-Control': 'no-cache' }, signal })
      if (signal.aborted) return
      if (response.status === 401) { router.push('/auth/login'); return }
      if (response.status === 404) { setState({ phase: 'missing' }); return }
      if (!response.ok) throw new Error(`Could not load ${subject}`)
      const data = await response.json() as T
      if (signal.aborted) return
      const changed = keep(data)
      setState((current) => (current.phase === 'ready' && !changed ? current : { phase: 'ready', data }))
    } catch (error) {
      if (signal.aborted) return
      console.error(`Error loading ${subject}:`, error instanceof Error ? error.message : 'unknown')
      // What this tab kept stays on screen when only the read behind it fails; a reload after a change says so instead.
      setState((current) => (current.phase === 'ready' && quiet ? current : { phase: 'error' }))
    }
  }, [url, subject, router])

  const given = Boolean(saved) || (first?.current === true && attempt === 0)
  useEffect(() => {
    if (given) return
    const request = new AbortController()
    queueMicrotask(() => { if (!request.signal.aborted) void load(request.signal, attempt === 0) })
    return () => request.abort()
  }, [load, attempt, given])

  const reload = useCallback(() => setAttempt((count) => count + 1), [])
  const retry = () => { setState({ phase: 'loading' }); reload() }
  const setData = (change: (data: T) => T) =>
    setState((current) => (current.phase === 'ready' ? { phase: 'ready', data: change(current.data) } : current))
  return { state, setState, reload, retry, setData }
}
