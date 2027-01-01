'use client'

import { useEffect, useState } from 'react'
import { useToast } from '@/components/ui/toast'
import { failureText } from '@/lib/failure-text'
import { spotifyRefreshRunSentence, type SpotifyRefreshStatus } from '@/lib/spotify-refresh'

// FT-0414: hook for the Spotify metadata refresh card in Integrations & Jobs.
// Shares the same route, single-flight lease and Spotify wait window as the scheduled job.

export type SpotifyRefreshAction = 'switch' | 'run' | 'retry' | 'end_wait'
export type SpotifyRefreshLoad = { phase: 'loading' } | { phase: 'error' } | { phase: 'ready'; status: SpotifyRefreshStatus; at: string }

const URL = '/api/admin/spotify-refresh'

export function useSpotifyRefresh({ known, onChanged }: {
  known?: { status: SpotifyRefreshStatus; at: string }
  onChanged: () => void
}) {
  const { showToast } = useToast()
  const [read, setRead] = useState<{ load: SpotifyRefreshLoad; over: string | undefined }>({ load: { phase: 'loading' }, over: undefined })
  const [tick, setTick] = useState(0)
  const [busy, setBusy] = useState<SpotifyRefreshAction | null>(null)
  const [error, setError] = useState('')
  const reload = () => setTick((n) => n + 1)
  const knownAt = known?.at

  const load: SpotifyRefreshLoad = known && (read.load.phase !== 'ready' || read.over !== knownAt)
    ? { phase: 'ready', ...known }
    : read.load

  useEffect(() => {
    if (knownAt && tick === 0) return
    const controller = new AbortController()
    fetch(URL, { cache: 'no-store', signal: controller.signal })
      .then(async (response) => {
        const data = await response.json().catch(() => null) as SpotifyRefreshStatus | null
        if (!response.ok || !data?.coverage) throw new Error('load')
        setRead({ load: { phase: 'ready', status: data, at: new Date().toISOString() }, over: knownAt })
      })
      .catch(() => {
        if (!controller.signal.aborted) {
          setRead((current) => (current.load.phase === 'ready' ? current : { ...current, load: { phase: 'error' } }))
        }
      })
    return () => controller.abort()
  }, [tick, knownAt])

  const send = async (kind: SpotifyRefreshAction, init: RequestInit) => {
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

  const toggle = async (enabled: boolean) => {
    if (!await send('switch', { method: 'PATCH', body: JSON.stringify({ enabled }) })) return false
    showToast({
      title: enabled ? 'Automatic Spotify refresh on' : 'Automatic Spotify refresh paused',
      description: enabled
        ? 'Artists, releases and Top Picks references will refresh in daily parts on the schedule.'
        : 'No scheduled parts will run until resumed. You can still run a part by hand.',
      type: 'success',
      duration: 5000,
    })
    return true
  }

  const run = async () => {
    const data = await send('run', { method: 'POST', body: JSON.stringify({ action: 'run' }) })
    if (!data) return
    showToast(data.status === 'busy'
      ? { title: 'A refresh run is already in progress', description: 'Try again when it finishes.', type: 'info', duration: 4000 }
      : { title: 'Refresh part finished', description: spotifyRefreshRunSentence(data), type: 'success', duration: 6000 })
  }

  const retry = async () => {
    const data = await send('retry', { method: 'POST', body: JSON.stringify({ action: 'retry_failed' }) })
    if (!data) return
    showToast(data.status === 'busy'
      ? { title: 'A refresh run is already in progress', description: 'Try again when it finishes.', type: 'info', duration: 4000 }
      : { title: 'Failed items retried', description: spotifyRefreshRunSentence(data), type: 'success', duration: 6000 })
  }

  const endWait = async () => {
    if (!await send('end_wait', { method: 'POST', body: JSON.stringify({ action: 'end_wait' }) })) return false
    showToast({ title: 'Wait ended', description: 'The next run asks Spotify once and stops again if it still refuses.', type: 'success', duration: 6000 })
    return true
  }

  return { load, busy, error, clearError: () => setError(''), reload, toggle, run, retry, endWait }
}
