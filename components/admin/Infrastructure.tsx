'use client'

import { useCallback, useEffect, useState } from 'react'
import { ExternalLink, RefreshCw } from 'lucide-react'
import { AdminRecordsLoading, AdminWorkspaceLayout } from '@/components/AdminWorkspace'
import { Alert } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Disclosure } from '@/components/ui/disclosure'
import { NativeSelect } from '@/components/ui/select'
import { ErrorState } from '@/components/ui/state-panel'
import { formatAdminTimestamp } from '@/lib/admin-time'
import {
  INFRASTRUCTURE, MONITORING_APPROVED, MONITORING_MINUTES, MONITORING_PLACES, PROVIDERS, amount, infrastructureWords, jobRequests, monitoringRequests,
  type InfrastructureFigure, type InfrastructureReading, type InfrastructureUsage, type Provider,
} from '@/lib/infrastructure/figures'
import { JOB_CALLS_PER_DAY } from '@/lib/job-runs'
import { Facts } from './IntegrationCard'
import './admin-directories.css'

// FT-0411: what Supabase and Vercel say about the use of their services, beside what the plans hold. Apart from Feature usage (Data Management), which is about members.
// Read when the page is opened or "Read again" is pressed (GET /api/admin/infrastructure). What monitoring adds is worked out below, on its own and called an estimate.

type Load = { phase: 'loading' } | { phase: 'error' } | { phase: 'ready'; usage: InfrastructureUsage }
const day = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' })
const number = (n: number) => n.toLocaleString('en-US')

export default function Infrastructure() {
  return (
    <AdminWorkspaceLayout section="infrastructure" title="Infrastructure" description="How much of Supabase and Vercel is used, as they report it. No key is ever shown.">
      <Usage />
    </AdminWorkspaceLayout>
  )
}

function Usage() {
  const [load, setLoad] = useState<Load>({ phase: 'loading' })
  const [attempt, setAttempt] = useState(0)
  const [reading, setReading] = useState(false)
  const [stale, setStale] = useState(false)
  const read = useCallback(() => { setReading(true); setStale(false); setAttempt((value) => value + 1) }, [])

  useEffect(() => {
    const controller = new AbortController()
    fetch('/api/admin/infrastructure', { cache: 'no-store', signal: controller.signal })
      .then(async (response) => {
        const data = await response.json().catch(() => null)
        if (!response.ok || !data?.figures) throw new Error('load')
        setLoad({ phase: 'ready', usage: data as InfrastructureUsage })
      })
      .catch(() => {
        if (controller.signal.aborted) return
        setLoad((current) => (current.phase === 'ready' ? current : { phase: 'error' }))
        setStale(true)
      })
      .finally(() => { if (!controller.signal.aborted) setReading(false) })
    return () => controller.abort()
  }, [attempt])

  if (load.phase === 'loading') return <AdminRecordsLoading label="Reading the usage" />
  if (load.phase === 'error') return <ErrorState title="Could not read the usage" description="Check your connection and try again." onRetry={() => { setLoad({ phase: 'loading' }); read() }} />
  const { usage } = load
  return (
    <div className="admin-directory-page">
      <div className="admin-directory-bar">
        <p className="admin-directory-count" role="status">Read {formatAdminTimestamp(usage.read_at)}</p>
        <Button variant="outline" onClick={read} loading={reading}><RefreshCw aria-hidden="true" />Read again</Button>
      </div>
      {stale && <Alert tone="danger">The usage could not be read again. What you see is from the last time that worked.</Alert>}
      {(Object.keys(PROVIDERS) as Provider[]).map((provider) => <Section key={provider} provider={provider} usage={usage} />)}
      <Estimates spotify={usage.spotify} />
    </div>
  )
}

function Section({ provider, usage }: { provider: Provider; usage: InfrastructureUsage }) {
  const { label, plan, console: address, from } = PROVIDERS[provider]
  const figures: readonly InfrastructureFigure[] = INFRASTRUCTURE.filter((figure) => figure.provider === provider)
  const rows = figures.map((figure) => ({ figure, reading: usage.figures[figure.id as keyof InfrastructureUsage['figures']] }))
  const known = rows.filter(({ reading }) => reading.state === 'read'), unknown = rows.filter(({ reading }) => reading.state !== 'read')
  return (
    <>
      <h2 className="admin-section-title">{label}</h2>
      <p className="admin-card-lede">What the {plan} plan includes is from <a href={from} target="_blank" rel="noreferrer" className="underline">{label}’s own page</a>, read on December 31, 2026.</p>
      {known.length > 0 && <ul className="admin-cards">{known.map(({ figure, reading }) => <Figure key={figure.id} figure={figure} reading={reading} days={usage.days} />)}</ul>}
      {unknown.length > 0 && (
        <>
          <dl className="admin-facts">
            {unknown.map(({ figure, reading }) => <div key={figure.id} className="contents"><dt>{figure.label}</dt><dd>{infrastructureWords(reading, usage.days)}. The plan includes {figure.included}.</dd></div>)}
          </dl>
          <div className="admin-card-actions"><Button variant="outline" asChild><a href={address} target="_blank" rel="noreferrer">Open {label}<ExternalLink aria-hidden="true" /></a></Button></div>
        </>
      )}
    </>
  )
}

function Figure({ figure, reading, days }: { figure: InfrastructureFigure; reading: InfrastructureReading; days: number }) {
  if (reading.state !== 'read') return null
  return (
    <li>
      <Disclosure as="h3" title={figure.label} summary={infrastructureWords(reading, days)}>
        <p className="admin-card-lede">{figure.about}</p>
        <Facts rows={[['The plan includes', figure.included], ...reading.course.map(({ from, quantity }) => [`From ${day.format(new Date(from))}`, amount(quantity, reading.unit)] as [string, string])]} />
      </Disclosure>
    </li>
  )
}

/** What looking after the application costs by itself, before something is changed outside. Nothing here is measured. */
function Estimates({ spotify }: { spotify?: InfrastructureUsage['spotify'] }) {
  const [minutes, setMinutes] = useState<number>(MONITORING_APPROVED.minutes)
  const [places, setPlaces] = useState<number>(MONITORING_APPROVED.places)
  const now = monitoringRequests(MONITORING_APPROVED.minutes, MONITORING_APPROVED.places), chosen = monitoringRequests(minutes, places), more = chosen - now
  return (
    <>
      <h2 className="admin-section-title">Estimates: what monitoring adds</h2>
      <p className="admin-card-lede">Worked out from how often something is asked, not measured. Change the numbers to see the effect first; how often an outside monitor asks is set at the monitor itself.</p>
      <div className="admin-usage-controls">
        <NativeSelect aria-label="How often the health addresses are asked" value={String(minutes)} onChange={(event) => setMinutes(Number(event.target.value))}>
          {MONITORING_MINUTES.map((value) => <option key={value} value={value}>Every {value} minutes</option>)}
        </NativeSelect>
        <NativeSelect aria-label="From how many places" value={String(places)} onChange={(event) => setPlaces(Number(event.target.value))}>
          {MONITORING_PLACES.map((value) => <option key={value} value={value}>From {value} {value === 1 ? 'place' : 'places'}</option>)}
        </NativeSelect>
      </div>
      <Facts rows={[
        ['Health addresses', `About ${number(chosen)} function calls a month${more === 0 ? ', the approved setting' : `, ${number(Math.abs(more))} ${more > 0 ? 'more' : 'fewer'} than the approved setting`}`],
        // Notifications and Apple Music every five minutes, Spotify metadata refresh once a day.
        ['Scheduled jobs', `About ${number(jobRequests(2 * JOB_CALLS_PER_DAY + 1))} function calls a month`],
        ...(spotify ? [
          [`Spotify refresh requests (${spotify.days}d)`, `${number(spotify.requests)} requests · ${number(spotify.taken_from_bot)} taken over from Music Bot`],
        ] as [string, string][] : []),
      ]} />
    </>
  )
}
