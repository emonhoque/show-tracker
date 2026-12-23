'use client'

import { useEffect, useRef, useState } from 'react'
import { format, parseISO } from 'date-fns'
import { Play, Square, TrendingUp } from 'lucide-react'
import { Alert } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { ProgressBar } from '@/components/ui/progress'
import { SegmentedControl } from '@/components/ui/segmented-control'
import { useToast } from '@/components/ui/toast'
import { flagFor } from '@/lib/admin-integrations'
import { formatAdminTimestamp } from '@/lib/admin-time'
import { Card, Facts, setLabel } from './IntegrationCard'
import { failureText } from '@/lib/failure-text'

// WS-H (FT-0355): the artist popularity import. An administrator chooses the year and whether to resume or refresh, then starts
// today's run: it repeats the same small batch until the day's request budget is used, the provider asks to slow down, or
// nothing is left, so one press covers the day's allowance. Nothing is scheduled. The page shows progress and the budget and
// never a figure or a key. Artwork reads what is stored and never calls the provider.

interface Status {
  year: number; years: number[]; tracked: number; done: number; unavailable: number; stale: number; refresh_since: string | null
  attempted: number; cap: number; period_ends: string | null; last_retrieved: string | null; configured: boolean
}
type Load = { phase: 'loading' } | { phase: 'error' } | { phase: 'ready'; status: Status }
type Mode = 'resume' | 'refresh'

const day = (value: string) => { try { return format(parseISO(value), 'MMM d, yyyy') } catch { return value } }

const STOP: Record<string, string> = {
  finished: 'Nothing is left to fetch for this year.',
  limit: 'Run more when you like.',
  budget: 'Today\'s request budget is used. Continue after it renews.',
  rate_limited: 'The provider asked to slow down. Try again later.',
  provider_low: 'The provider\'s own allowance is nearly used. Continue after it renews.',
  error: 'The provider did not answer. Nothing was changed. Try again later.',
  busy: 'Another batch is running. Try again in a minute.',
}
/** A day's allowance is 18 requests: three batches of six. */
const MAX_BATCHES = 3

export function PopularityCard() {
  const { showToast } = useToast()
  const [load, setLoad] = useState<Load>({ phase: 'loading' })
  const [year, setYear] = useState<number | null>(null)
  const [mode, setMode] = useState<Mode>('resume')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [attempt, setAttempt] = useState(0)
  const stopping = useRef(false)
  /** The year on the card: it stays while another one loads, and when that one cannot be read. */
  const shownYear = useRef<number | null>(null)

  useEffect(() => {
    const controller = new AbortController()
    fetch(`/api/admin/popularity${year ? `?year=${year}` : ''}`, { cache: 'no-store', signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) throw new Error()
        const status = await response.json() as Status
        if (!Array.isArray(status.years) || typeof status.year !== 'number') throw new Error()
        shownYear.current = status.year
        setLoad({ phase: 'ready', status })
      })
      .catch(() => {
        if (controller.signal.aborted) return
        const shown = shownYear.current
        if (shown === null) { setLoad({ phase: 'error' }); return }
        setError(`The figures${year ? ` for ${year}` : ''} could not be read. Try again.`)
        if (year && year !== shown) setYear(shown)
      })
    return () => controller.abort()
  }, [attempt, year])

  const run = async (chosen: number) => {
    setBusy(true)
    setError('')
    stopping.current = false
    let fetched = 0
    let stop = 'limit'
    try {
      for (let n = 0; n < MAX_BATCHES && !stopping.current; n++) {
        const response = await fetch('/api/admin/popularity', {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ year: chosen, mode, begin: n === 0 }),
        })
        const data = await response.json().catch(() => ({})) as { stop?: string; recorded?: number; unknown?: number; error?: string }
        if (!response.ok) {
          if (data.stop === 'busy') { stop = 'busy'; break }
          throw new Error(data.error ?? 'Something went wrong. Try again.')
        }
        fetched += (data.recorded ?? 0) + (data.unknown ?? 0)
        stop = data.stop ?? 'limit'
        if (stop !== 'limit') break
      }
      showToast({ title: `${fetched} ${fetched === 1 ? 'artist' : 'artists'} updated for ${chosen}`, description: STOP[stop] ?? STOP.limit, type: ['error', 'rate_limited', 'busy'].includes(stop) ? 'info' : 'success', duration: 6000 })
    } catch (caught) {
      setError(failureText(caught, 'Something went wrong. Try again.'))
    } finally {
      setBusy(false)
      setAttempt((value) => value + 1)
    }
  }

  if (load.phase !== 'ready') {
    return <Card title="Artist popularity" icon={<TrendingUp aria-hidden="true" />} flag={load.phase === 'error' ? flagFor('unknown') : null}
      summary={load.phase === 'loading' ? 'Loading…' : 'The import status could not be read'} lede="The import status is not available right now." />
  }
  const s = load.status
  const chosenYear = year ?? s.year
  const changing = chosenYear !== s.year
  const waiting = mode === 'refresh' ? s.stale + Math.max(0, s.tracked - s.done) : Math.max(0, s.tracked - s.done)
  const idle = mode === 'refresh' && s.stale === 0 ? s.done + Math.max(0, s.tracked - s.done) : waiting
  return (
    <Card title="Artist popularity" icon={<TrendingUp aria-hidden="true" />} 
      summary={`${s.configured ? '' : 'Off, provider key not set · '}${s.done} of ${s.tracked} artists for ${s.year}`}
      lede="Orders artists seen equally often in the Festival Lineup artwork by Spotify monthly listeners. Choose the year: resuming fetches artists with no figure for that year; refreshing replaces that year's older figures and never touches another year. Run today's allowance does the whole day in one press; nothing is scheduled. The artwork reads what is stored and never calls the provider."
      actions={(
        <>
          {busy
            ? <Button variant="outline" onClick={() => { stopping.current = true }}><Square aria-hidden="true" />Stop after this batch</Button>
            : <Button onClick={() => void run(s.year)} disabled={!s.configured || changing || idle === 0 || s.attempted >= s.cap}><Play aria-hidden="true" />{mode === 'refresh' && s.stale === 0 ? 'Start a new refresh' : 'Run today\'s allowance'}</Button>}
        </>
      )}>
      <SegmentedControl label="Year to import" value={String(chosenYear)} onValueChange={(value) => { setError(''); setYear(Number(value)) }}
        options={s.years.map((y) => ({ value: String(y), label: String(y) }))} />
      <SegmentedControl label="Import mode" value={mode} onValueChange={setMode}
        options={[{ value: 'resume', label: 'Resume' }, { value: 'refresh', label: 'Refresh' }]} />
      <Facts rows={[
        ['Provider key', setLabel(s.configured)],
        [`Artists with a ${s.year} snapshot`, `${s.done} of ${s.tracked}`],
        ['Refresh under way', s.refresh_since ? `since ${day(s.refresh_since)} · ${s.stale} older figures left` : 'None'],
        ['Provider has no figure', String(s.unavailable)],
        ['Requests this period', `${s.attempted} of ${s.cap}${s.period_ends ? ` · renews ${formatAdminTimestamp(s.period_ends)}` : ''}`],
        ['Last retrieved', s.last_retrieved ? day(s.last_retrieved) : 'Never'],
      ]} />
      {s.tracked > 0 && <ProgressBar value={s.done} max={s.tracked} label={`Artists with a ${s.year} snapshot`} size="sm" />}
      {error && <Alert tone="danger">{error}</Alert>}
    </Card>
  )
}
