'use client'

import { useCallback, useEffect, useState, type ReactNode } from 'react'
import Link from '@/components/PressLink'
import { ArrowRight, CheckCircle2, RefreshCw } from 'lucide-react'
import { AdminRecordsLoading, AdminWorkspaceLayout } from '@/components/AdminWorkspace'
import { Alert } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Disclosure } from '@/components/ui/disclosure'
import { ErrorState } from '@/components/ui/state-panel'
import { DUPLICATE_REASON_LABELS, type DuplicateReason, type TicketLinkNote } from '@/lib/admin-directories'
import { formatAdminTimestamp } from '@/lib/admin-time'
import {
  DIAGNOSTIC_CLASSES, DIAGNOSTIC_CLASS_LABELS, DIAGNOSTIC_CLASS_TONES, OVERVIEW_COUNT_LABELS, OVERVIEW_COUNT_LINKS, diagnosticClassCount, diagnosticSummary, orderedDiagnostics,
  type DataOverview, type DiagnosticCheck, type DiagnosticDefinition, type DiagnosticId,
} from '@/lib/data-diagnostics'
import { artistPath, venuePath } from '@/lib/entities'
import { useReturnedScroll, useReturnMemory } from '@/lib/navigation-history'
import { seriesPath, showPath } from '@/lib/show-share'
import { formatBostonDate } from '@/lib/time'
import './admin-directories.css'

// MAINT-22 (22D): Data Management. Read-only diagnostics computed when the page is opened or "Check again" is pressed
// (GET /api/admin/data → public.admin_data_overview). Each finding explains itself and links to the existing page where
// it can be dealt with; nothing here changes data. Counts and record names only: no member or private detail.

type Load = { phase: 'loading' } | { phase: 'error' } | { phase: 'ready'; overview: DataOverview }

export default function DataManagement() {
  return (
    <AdminWorkspaceLayout section="data-management" title="Data Management" description="A read-only check of the catalog: totals, possible duplicates and missing information. Nothing is changed here.">
      <Overview />
    </AdminWorkspaceLayout>
  )
}

function Overview() {
  const [load, setLoad] = useState<Load>({ phase: 'loading' })
  useReturnedScroll(useReturnMemory('admin:data'), load.phase === 'ready')
  const [attempt, setAttempt] = useState(0)
  const [checking, setChecking] = useState(false)
  const [stale, setStale] = useState(false)
  const check = useCallback(() => { setChecking(true); setStale(false); setAttempt((value) => value + 1) }, [])

  useEffect(() => {
    const controller = new AbortController()
    fetch('/api/admin/data', { cache: 'no-store', signal: controller.signal })
      .then(async (response) => {
        const data = await response.json().catch(() => null)
        if (!response.ok || !data?.checks) throw new Error('load')
        setLoad({ phase: 'ready', overview: data as DataOverview })
      })
      .catch(() => {
        if (controller.signal.aborted) return
        setLoad((current) => (current.phase === 'ready' ? current : { phase: 'error' }))
        setStale(true)
      })
      .finally(() => { if (!controller.signal.aborted) setChecking(false) })
    return () => controller.abort()
  }, [attempt])

  if (load.phase === 'loading') return <AdminRecordsLoading label="Checking the data" />
  if (load.phase === 'error') return <ErrorState title="Could not check the data" description="Check your connection and try again." onRetry={() => { setLoad({ phase: 'loading' }); check() }} />

  const { overview } = load
  const findings = orderedDiagnostics(overview)
  const found = findings.filter((finding) => finding.check.count > 0)
  const clear = findings.filter((finding) => finding.check.count === 0)
  const summary = diagnosticSummary(overview)
  return (
    <div className="admin-directory-page">
      <div className="admin-directory-bar">
        <p className="admin-directory-count" role="status">Checked {formatAdminTimestamp(overview.generated_at)}</p>
        <Button variant="outline" onClick={check} loading={checking}><RefreshCw aria-hidden="true" />Check again</Button>
      </div>
      {stale && <Alert tone="danger">The data could not be checked again. What you see is from the last check that worked.</Alert>}

      <Disclosure as="h2" title="Totals" defaultOpen
        summary={`${overview.counts.shows?.toLocaleString('en-US') ?? 0} shows · ${overview.counts.artists?.toLocaleString('en-US') ?? 0} artists · ${overview.counts.venues?.toLocaleString('en-US') ?? 0} venues`}>
      <dl className="admin-stats">
        {OVERVIEW_COUNT_LABELS.filter(([key]) => typeof overview.counts[key] === 'number').map(([key, label]) => (
          <div key={key} className="admin-stat">
            <dt>{label}</dt>
            <dd>
              {OVERVIEW_COUNT_LINKS[key]
                ? <Link href={OVERVIEW_COUNT_LINKS[key]!} className="underline" aria-label={`${overview.counts[key].toLocaleString('en-US')} ${label.toLowerCase()}: open the list`}>{overview.counts[key].toLocaleString('en-US')}</Link>
                : overview.counts[key].toLocaleString('en-US')}
            </dd>
          </div>
        ))}
      </dl>
      <p className="admin-card-lede">
        Release and Spotify checks live in{' '}
        <Link href="/profile/settings/admin/releases?tab=spotify" className="underline">Release Management</Link>.
        {' '}Missing Apple Music links are optional, not defects.
      </p>
      </Disclosure>

      <h2 className="admin-section-title">Findings</h2>
      <p className="admin-card-lede">
        {DIAGNOSTIC_CLASSES.map((kind) => diagnosticClassCount(kind, summary[kind])).join(' · ')}.
        {' '}Open a finding to see what to do. Nothing is repaired automatically.
      </p>
      {found.length === 0
        ? <p className="admin-card-lede">No findings.</p>
        : (
          <ul className="admin-cards">
            {found.map(({ id, check: result, definition }) => <Finding key={id} id={id} check={result} definition={definition} />)}
          </ul>
        )}

      {clear.length > 0 && (
        <Disclosure as="h2" title="Nothing found" summary={`${clear.length} ${clear.length === 1 ? 'check' : 'checks'} came back clear`}>
          <ul className="admin-samples">
            {clear.map(({ id, definition }) => (
              <li key={id}><CheckCircle2 aria-hidden="true" className="mr-1 inline size-4 text-success" />{definition.title}</li>
            ))}
          </ul>
        </Disclosure>
      )}
    </div>
  )
}

function Finding({ id, check, definition }: { id: DiagnosticId; check: DiagnosticCheck; definition: DiagnosticDefinition }) {
  const titleId = `finding-${id}`
  const shown = check.samples.length
  return (
    <li>
      <Disclosure as="h3" id={titleId} title={`${definition.title}: ${check.count.toLocaleString('en-US')}`} summary={definition.what}
        status={<Badge variant={DIAGNOSTIC_CLASS_TONES[definition.kind]}>{DIAGNOSTIC_CLASS_LABELS[definition.kind]}</Badge>}>
      <dl className="admin-facts">
        <div className="contents"><dt>Why it matters</dt><dd>{definition.why}</dd></div>
        <div className="contents"><dt>What to do</dt><dd>{definition.action}</dd></div>
      </dl>
      {shown > 0 && (
        <>
          <p className="admin-section-title">{shown < check.count ? `First ${shown} of ${check.count.toLocaleString('en-US')}` : 'Records'}</p>
          <ul className="admin-samples">
            {check.samples.map((sample, index) => <li key={index}>{renderSample(definition.samples, sample)}</li>)}
          </ul>
        </>
      )}
      {definition.where && (
        <div className="admin-card-actions">
          <Button variant="outline" asChild><Link href={definition.where.href}>{definition.where.label}<ArrowRight aria-hidden="true" /></Link></Button>
        </div>
      )}
      </Disclosure>
    </li>
  )
}

type Ref = { id: string; slug: string | null }
function renderSample(kind: DiagnosticDefinition['samples'], raw: unknown): ReactNode {
  const sample = raw as Record<string, unknown>
  switch (kind) {
    case 'show': {
      const show = sample as Ref & { title: string; date_time: string; venue: string; city: string }
      return <><Link href={showPath(show)}>{show.title}</Link> <span>· {formatBostonDate(show.date_time)} · {show.venue}, {show.city}</span></>
    }
    case 'show_link': {
      const show = sample as Ref & { title: string; date_time: string; venue: string; link: TicketLinkNote }
      return <><Link href={showPath(show)}>{show.title}</Link> <span>· {formatBostonDate(show.date_time)} · {[show.venue, show.link.site, ...show.link.reasons].filter(Boolean).join(' · ')}</span></>
    }
    case 'venue': {
      const venue = sample as Ref & { name: string; city: string }
      return <><Link href={venuePath(venue)}>{venue.name}</Link> <span>· {venue.city}</span></>
    }
    case 'venue_pair': {
      const pair = sample as { reasons: DuplicateReason[]; a: Ref & { name: string; city: string } | null; b: Ref & { name: string; city: string } | null }
      if (!pair.a || !pair.b) return null
      return (
        <>
          <Link href={venuePath(pair.a)}>{pair.a.name}</Link> and <Link href={venuePath(pair.b)}>{pair.b.name}</Link>
          <span> · {pair.a.city} · {pair.reasons.map((reason) => DUPLICATE_REASON_LABELS[reason] ?? reason).join(', ')}</span>
        </>
      )
    }
    case 'artist_group': {
      const group = sample as { artists: Array<Ref & { name: string; disambiguation: string | null; spotify_linked: boolean }> }
      return group.artists.map((artist, index) => (
        <span key={artist.id}>
          {index > 0 && ' · '}
          <Link href={artistPath(artist)}>{artist.name}</Link>
          <span>{artist.disambiguation ? ` (${artist.disambiguation})` : ''}{artist.spotify_linked ? ', Spotify' : ', no Spotify'}</span>
        </span>
      ))
    }
    case 'group': {
      const group = sample as Ref & { name: string }
      return <Link href={seriesPath(group)}>{group.name}</Link>
    }
    case 'artist': {
      const artist = sample as Ref & { name: string }
      return <Link href={artistPath(artist)}>{artist.name}</Link>
    }
    default:
      return null
  }
}
