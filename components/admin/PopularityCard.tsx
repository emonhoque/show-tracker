'use client'

import { useCallback, useEffect, useState } from 'react'
import { Play, TrendingUp } from 'lucide-react'
import { Alert } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { ProgressBar } from '@/components/ui/progress'
import { useToast } from '@/components/ui/toast'
import { formatAdminTimestamp } from '@/lib/admin-time'
import { Card, Facts, setLabel } from './IntegrationCard'

// WS-H (FT-0355): the artist popularity import. An administrator starts each small batch; nothing is scheduled. The page shows
// progress and the request budget and never a figure or a key. Artwork reads the stored snapshot and never calls the provider.

interface Status { year: number; tracked: number; done: number; unavailable: number; attempted: number; cap: number; period_ends: string | null; last_retrieved: string | null; configured: boolean }
type Load = { phase: 'loading' } | { phase: 'error' } | { phase: 'ready'; status: Status }

const STOP: Record<string, string> = {
  finished: 'Nothing is left to fetch for this year.',
  limit: 'The batch is finished. Run another when you like.',
  budget: 'Today\'s request budget is used. Continue after it renews.',
  rate_limited: 'The provider asked to slow down. Try again later.',
  provider_low: 'The provider\'s own allowance is nearly used. Continue after it renews.',
  error: 'The provider did not answer. Nothing was changed. Try again later.',
}

export function PopularityCard() {
  const { showToast } = useToast()
  const [load, setLoad] = useState<Load>({ phase: 'loading' })
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const [attempt, setAttempt] = useState(0)
  const read = useCallback(() => setAttempt((value) => value + 1), [])
  useEffect(() => {
    const controller = new AbortController()
    fetch('/api/admin/popularity', { cache: 'no-store', signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) throw new Error()
        setLoad({ phase: 'ready', status: await response.json() as Status })
      })
      .catch((error) => { if (!(error instanceof DOMException && error.name === 'AbortError')) setLoad({ phase: 'error' }) })
    return () => controller.abort()
  }, [attempt])

  const run = async () => {
    setBusy(true)
    setError('')
    try {
      const response = await fetch('/api/admin/popularity', { method: 'POST' })
      const data = await response.json().catch(() => ({})) as { stop?: string; recorded?: number; unknown?: number; error?: string }
      if (!response.ok) throw new Error(data.error ?? 'Something went wrong. Try again.')
      const fetched = (data.recorded ?? 0) + (data.unknown ?? 0)
      showToast({ title: `${fetched} ${fetched === 1 ? 'artist' : 'artists'} updated`, description: STOP[data.stop ?? 'limit'], type: 'success', duration: 5000 })
      read()
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Something went wrong. Try again.')
    } finally {
      setBusy(false)
    }
  }

  if (load.phase !== 'ready') {
    return <Card title="Artist popularity" icon={<TrendingUp aria-hidden="true" />} state="unknown"
      summary={load.phase === 'loading' ? 'Loading' : 'Status could not be read'} lede="The import status is not available right now." />
  }
  const s = load.status
  const left = Math.max(0, s.tracked - s.done)
  return (
    <Card title="Artist popularity" icon={<TrendingUp aria-hidden="true" />} state={s.configured ? 'on_demand' : 'not_configured'}
      summary={`${s.done} of ${s.tracked} artists for ${s.year}`}
      lede="Orders artists seen equally often in the Festival Lineup artwork by Spotify monthly listeners. An administrator runs each batch; nothing is scheduled. The artwork reads what is stored and never calls the provider."
      actions={<Button onClick={() => void run()} loading={busy} disabled={busy || !s.configured || left === 0 || s.attempted >= s.cap}><Play aria-hidden="true" />Run a batch</Button>}>
      <Facts rows={[
        ['Provider key', setLabel(s.configured)],
        ['Artists with a snapshot', `${s.done} of ${s.tracked}`],
        ['Provider has no figure', String(s.unavailable)],
        ['Requests this period', `${s.attempted} of ${s.cap}${s.period_ends ? ` · renews ${formatAdminTimestamp(s.period_ends)}` : ''}`],
        ['Last retrieved', s.last_retrieved ?? 'Never'],
      ]} />
      {s.tracked > 0 && <ProgressBar value={s.done} max={s.tracked} label={`Artists with a ${s.year} snapshot`} size="sm" />}
      {error && <Alert tone="danger">{error}</Alert>}
    </Card>
  )
}
