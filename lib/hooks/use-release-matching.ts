'use client'

import { useEffect, useRef, useState } from 'react'
import { useToast } from '@/components/ui/toast'
import { failureText } from '@/lib/failure-text'
import { matchingScheduler, runSentence, type MatchingStatus } from '@/lib/release-apple-music'

// V2.2 UI audit: the automatic Apple Music matching in one place. Integrations & Jobs shows every figure and control; Release
// Management shows a line and the actions that belong beside the list. Both read and act through this hook, so they use the
// same route, lease and request budget, and say the same thing.

export type MatchingAction = 'switch' | 'run' | 'retry'
/** `at` is when the status was read: "no call in 15 minutes" is judged against it. */
export type MatchingLoad = { phase: 'loading' } | { phase: 'error' } | { phase: 'ready'; status: MatchingStatus; at: string }

const URL = '/api/releases/apple-music/matching'

const WATCHED_MS = 15_000
/** Without a change in the counts for this long, the figures are read less often: a page left open asks for nothing new. */
const STILL_AFTER_MS = 5 * 60_000
const STILL_MS = 2 * 60_000

export function useReleaseMatching({ known, refresh = 0, onChanged }: {
  /** A status the page has read already; a newer read of the page replaces what this hook knows. */
  known?: { status: MatchingStatus; at: string }
  /** Changes when a link in the list changed, so the figures are read again. */
  refresh?: number
  /** After a batch, a retry or the switch: links may have changed elsewhere on the page. */
  onChanged: () => void
}) {
  const { showToast } = useToast()
  const [read, setRead] = useState<{ load: MatchingLoad; over: string | undefined }>({ load: { phase: 'loading' }, over: undefined })
  const [tick, setTick] = useState(0)
  const [busy, setBusy] = useState<MatchingAction | null>(null)
  const [error, setError] = useState('')
  /** When something last moved (the counts, an action, a return to the page), and when the figures were last asked for. */
  const moved = useRef({ at: 0, counts: '' })
  const asked = useRef(0)
  const reload = () => { moved.current.at = Date.now(); setTick((n) => n + 1) }
  const knownAt = known?.at
  // What the page read stands until this hook has read something after it.
  const load: MatchingLoad = known && (read.load.phase !== 'ready' || read.over !== knownAt) ? { phase: 'ready', ...known } : read.load

  // Read on opening (unless the page just did), after every change, and while the page is visible: the scheduler works in the
  // background, so the figures move on their own. Every 15 seconds while they do, every two minutes once they stand still.
  useEffect(() => {
    if (knownAt && tick === 0) return
    const controller = new AbortController()
    asked.current = Date.now()
    fetch(URL, { cache: 'no-store', signal: controller.signal })
      .then(async (response) => {
        const data = await response.json().catch(() => null) as MatchingStatus | null
        if (!response.ok || !data?.counts) throw new Error('load')
        const counts = JSON.stringify(data.counts)
        if (counts !== moved.current.counts) moved.current = { at: Date.now(), counts }
        setRead({ load: { phase: 'ready', status: data, at: new Date().toISOString() }, over: knownAt })
      })
      .catch(() => { if (!controller.signal.aborted) setRead((current) => (current.load.phase === 'ready' ? current : { ...current, load: { phase: 'error' } })) })
    return () => controller.abort()
  }, [tick, refresh, knownAt])
  useEffect(() => {
    moved.current.at = Date.now()
    const timer = setInterval(() => {
      const still = Date.now() - moved.current.at > STILL_AFTER_MS
      if (document.visibilityState === 'visible' && (!still || Date.now() - asked.current >= STILL_MS)) setTick((n) => n + 1)
    }, WATCHED_MS)
    const back = () => { if (document.visibilityState === 'visible') { moved.current.at = Date.now(); setTick((n) => n + 1) } }
    document.addEventListener('visibilitychange', back)
    return () => { clearInterval(timer); document.removeEventListener('visibilitychange', back) }
  }, [])

  const send = async (kind: MatchingAction, init: RequestInit) => {
    setBusy(kind)
    setError('')
    try {
      const response = await fetch(URL, { ...init, headers: { 'Content-Type': 'application/json' } })
      const data = await response.json().catch(() => ({})) as Record<string, unknown>
      if (!response.ok) throw new Error(typeof data.error === 'string' ? data.error : 'Something went wrong. Try again.')
      reload()
      onChanged()
      return data
    } catch (caught) {
      setError(failureText(caught, 'Something went wrong. Try again.'))
      return null
    } finally {
      setBusy(null)
    }
  }

  /** Resolves to whether the switch was changed, so the confirmation stays open with the message when it was not. */
  const toggle = async (enabled: boolean) => {
    const calling = load.phase === 'ready' && matchingScheduler(load.status, load.at) === 'calling'
    if (!await send('switch', { method: 'PATCH', body: JSON.stringify({ enabled }) })) return false
    showToast({
      title: enabled ? 'Automatic matching on' : 'Automatic matching off',
      description: !enabled ? 'No further automatic searches. Links already made are kept.'
        : calling ? 'Releases are searched in small batches on the schedule.'
        : 'Releases are searched once the scheduler calls. Until then, run a batch by hand.',
      type: 'success', duration: 5000,
    })
    return true
  }
  const run = async () => {
    const data = await send('run', { method: 'POST', body: JSON.stringify({ action: 'run' }) })
    if (!data) return
    showToast(data.status === 'busy'
      ? { title: 'A batch is already running', description: 'Try again when it finishes.', type: 'info', duration: 4000 }
      : { title: 'Batch finished', description: runSentence(data), type: 'success', duration: 6000 })
  }
  const retry = async () => {
    const data = await send('retry', { method: 'POST', body: JSON.stringify({ action: 'retry_failed' }) })
    if (!data) return
    const n = typeof data.retried === 'number' ? data.retried : 0
    showToast({
      title: n ? 'Failed searches queued' : 'Nothing to retry',
      description: n ? `${n} ${n === 1 ? 'release is' : 'releases are'} due at the next run.` : 'No failed search is waiting.',
      type: 'success', duration: 4000,
    })
  }

  return { load, busy, error, clearError: () => setError(''), reload, toggle, run, retry }
}
