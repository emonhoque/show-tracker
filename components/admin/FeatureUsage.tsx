'use client'

import { useCallback, useEffect, useState } from 'react'
import { RefreshCw } from 'lucide-react'
import { AdminRecordsLoading } from '@/components/AdminWorkspace'
import { Alert } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Disclosure } from '@/components/ui/disclosure'
import { SegmentedControl } from '@/components/ui/segmented-control'
import { NativeSelect } from '@/components/ui/select'
import { ErrorState } from '@/components/ui/state-panel'
import { formatAdminTimestamp } from '@/lib/admin-time'
import { audienceWords } from '@/lib/feature-access'
import { USAGE_CATEGORIES, type FigureId, type UsageCategory } from '@/lib/feature-usage/figures'
import { PERIODS, PERIOD_LABELS, SORTS, SORT_LABELS, courseOf, monthWords, readingOf, readingWords, usageRows, type FeatureUsage as Usage, type Period, type UsageRow, type UsageSort } from '@/lib/feature-usage/usage'
import { Facts } from './IntegrationCard'
import './admin-directories.css'

// FT-0412: how much each feature is used, never by whom. Counted by the database when this view is opened or "Count again" is pressed (GET /api/admin/feature-usage), all
// periods at once, so that filtering and sorting ask nothing. Nothing polls.

type Load = { phase: 'loading' } | { phase: 'error' } | { phase: 'ready'; usage: Usage }
const number = (n: number) => n.toLocaleString('en-US')
const members = (n: number) => `${number(n)} ${n === 1 ? 'member' : 'members'}`

export function FeatureUsage() {
  const [load, setLoad] = useState<Load>({ phase: 'loading' })
  const [attempt, setAttempt] = useState(0)
  const [counting, setCounting] = useState(false)
  const [stale, setStale] = useState(false)
  const [period, setPeriod] = useState<Period>('all')
  const [category, setCategory] = useState<UsageCategory | 'all'>('all')
  const [sort, setSort] = useState<UsageSort>('most')
  const count = useCallback(() => { setCounting(true); setStale(false); setAttempt((value) => value + 1) }, [])

  useEffect(() => {
    const controller = new AbortController()
    fetch('/api/admin/feature-usage', { cache: 'no-store', signal: controller.signal })
      .then(async (response) => {
        const data = await response.json().catch(() => null)
        if (!response.ok || !data?.figures) throw new Error('load')
        setLoad({ phase: 'ready', usage: data as Usage })
      })
      .catch(() => {
        if (controller.signal.aborted) return
        setLoad((current) => (current.phase === 'ready' ? current : { phase: 'error' }))
        setStale(true)
      })
      .finally(() => { if (!controller.signal.aborted) setCounting(false) })
    return () => controller.abort()
  }, [attempt])

  if (load.phase === 'loading') return <AdminRecordsLoading label="Counting" />
  if (load.phase === 'error') return <ErrorState title="Could not count how features are used" description="Check your connection and try again." onRetry={() => { setLoad({ phase: 'loading' }); count() }} />

  const { usage } = load
  const { counted, missing } = usageRows(usage, { period, category, sort })
  return (
    <div className="admin-directory-page">
      <div className="admin-directory-bar">
        <p className="admin-directory-count" role="status">Counted {formatAdminTimestamp(usage.counted_at)} · {number(usage.members)} active {usage.members === 1 ? 'member' : 'members'}</p>
        <Button variant="outline" onClick={count} loading={counting}><RefreshCw aria-hidden="true" />Count again</Button>
      </div>
      {stale && <Alert tone="danger">The features could not be counted again. What you see is from the last count that worked.</Alert>}
      <p className="admin-card-lede">Numbers only, never who. They come from records members keep in the app anyway, so nothing extra is collected, and records that were deleted are not in them. 0 means counted, and there is none.</p>

      <div className="admin-usage-controls">
        <SegmentedControl label="Period" value={period} onValueChange={setPeriod} options={PERIODS.map((value) => ({ value, label: PERIOD_LABELS[value] }))} />
        <NativeSelect aria-label="Category" value={category} onChange={(event) => setCategory(event.target.value as UsageCategory | 'all')}>
          <option value="all">All categories</option>
          {Object.entries(USAGE_CATEGORIES).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </NativeSelect>
        <NativeSelect aria-label="Sort features" value={sort} onChange={(event) => setSort(event.target.value as UsageSort)}>
          {SORTS.map((value) => <option key={value} value={value}>{SORT_LABELS[value]}</option>)}
        </NativeSelect>
      </div>

      <h2 className="admin-section-title">Counted</h2>
      {counted.length > 0
        ? <ul className="admin-cards">{counted.map((row) => <Figure key={row.figure.id} usage={usage} row={row} period={period} />)}</ul>
        : <p className="admin-card-lede">Nothing in this category can be counted for this period.</p>}

      {missing.length > 0 && (
        <>
          <h2 className="admin-section-title">Not available</h2>
          <p className="admin-card-lede">These are not zeros: nothing is known about them.</p>
          <dl className="admin-facts">
            {missing.map(({ id, label, words }) => <div key={id} className="contents"><dt>{label}</dt><dd>{words}</dd></div>)}
          </dl>
        </>
      )}
    </div>
  )
}

function Figure({ usage, row: { figure, reading }, period }: { usage: Usage; row: UsageRow; period: Period }) {
  const access = figure.feature ? usage.features[figure.feature] : null, course = courseOf(usage, figure.id as FigureId), old = usage.figures[figure.id as FigureId]?.old ?? 0
  const recent = readingOf(usage, figure, '30')
  return (
    <li>
      <Disclosure as="h3" title={figure.label} summary={readingWords(reading, figure, period)}>
        <p className="admin-card-lede">{figure.about}{figure.limit && ` ${figure.limit}`}</p>
        <Facts rows={[
          ...(period === '30' || figure.dated === 'none' ? [] : [['Last 30 days', readingWords(recent, figure, 'all')] as [string, string]]),
          ['Available to', access ? audienceWords({ audience: access.audience, selected: access.have }) : 'Everyone'],
          ...(reading.state === 'counted' && reading.former > 0 ? [['No longer have it', `${members(reading.former)} with records`] as [string, string]] : []),
          ...(figure.hides ? [['Hidden by', members(usage.hidden[figure.hides] ?? 0)] as [string, string]] : []),
          ...(old > 0 ? [['From the first version', `${number(old)} ${old === 1 ? 'record carries' : 'records carry'} a name of the first Show Tracker, so not all of this was use of this version`] as [string, string]] : []),
          ...(figure.dated === 'changed' ? [['Dates', 'Only the last change is kept, so a period counts what was changed in it, and there is no course by month'] as [string, string]] : []),
          ...(figure.dated === 'none' ? [['Dates', 'None are kept, so there is no course by month'] as [string, string]] : []),
        ]} />
        {course && course.months.length > 0 && (
          <>
            <p className="admin-section-title">By month</p>
            <Facts rows={[
              ...course.months.map(({ month, records }) => [monthWords(month), number(records)] as [string, string]),
              ...(course.earlier > 0 ? [['Earlier', number(course.earlier)] as [string, string]] : []),
            ]} />
          </>
        )}
      </Disclosure>
    </li>
  )
}
