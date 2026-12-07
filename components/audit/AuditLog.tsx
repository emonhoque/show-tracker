'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { History, SlidersHorizontal, X } from 'lucide-react'
import { AdminRecordsLoading, AdminWorkspaceLayout } from '@/components/AdminWorkspace'
import { AuditEntry, type AuditRecordRef } from '@/components/audit/AuditEntry'
import { Alert } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Field } from '@/components/ui/form'
import { Input } from '@/components/ui/input'
import { SearchField } from '@/components/ui/search-field'
import { NativeSelect } from '@/components/ui/select'
import { EmptyState, ErrorState } from '@/components/ui/state-panel'
import { AUDIT_ACTIONS, AUDIT_RECORDS, auditDays, auditPersonLabel, type AuditEvent, type AuditPage, type AuditPerson } from '@/lib/audit'
import './audit.css'

const NO_FILTERS = { search: '', record: '', action: '', actor: '', from: '', to: '' }
type Filters = typeof NO_FILTERS

async function readPage(params: URLSearchParams, signal: AbortSignal): Promise<AuditPage> {
  const response = await fetch(`/api/audit/admin?${params}`, { cache: 'no-store', signal })
  if (!response.ok) throw new Error('Could not load the audit log')
  return response.json()
}

export default function AuditLogAdmin() {
  return (
    <AdminWorkspaceLayout section="audit-log" title="Audit log" description="Who changed shows, lineups, groups, artists and venues.">
      <AuditLog />
    </AdminWorkspaceLayout>
  )
}

function AuditLog() {
  const [filters, setFilters] = useState<Filters>(NO_FILTERS)
  const [search, setSearch] = useState('')
  const [record, setRecord] = useState<AuditRecordRef | null>(null)
  const [filtersOpen, setFiltersOpen] = useState(false)
  const [events, setEvents] = useState<AuditEvent[] | null>(null)
  const [more, setMore] = useState(false)
  const [actors, setActors] = useState<AuditPerson[]>([])
  const [failed, setFailed] = useState(false)
  const [loadingMore, setLoadingMore] = useState(false)
  const [moreFailed, setMoreFailed] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const request = useRef<AbortController | null>(null)

  useEffect(() => {
    const timer = setTimeout(() => setSearch(filters.search.trim()), 300)
    return () => clearTimeout(timer)
  }, [filters.search])

  const { record: type, action, actor, from, to } = filters
  const entity = record?.id
  const query = useCallback(() => {
    const params = new URLSearchParams()
    for (const [key, value] of Object.entries({ search, record: type, action, actor, from, to, entity })) {
      if (value) params.set(key, value)
    }
    return params
  }, [search, type, action, actor, from, to, entity])

  // A change of filter replaces the list; a response for an older filter is abandoned.
  const [shownKey, setShownKey] = useState('')
  const key = `${query()}#${attempt}`
  if (shownKey !== key) {
    setShownKey(key)
    setEvents(null)
    setFailed(false)
    setMoreFailed(false)
    setLoadingMore(false)
  }
  useEffect(() => {
    request.current?.abort()
    const controller = new AbortController()
    request.current = controller
    readPage(query(), controller.signal).then((page) => {
      setEvents(page.events)
      setMore(page.more)
      if (page.actors) setActors(page.actors)
    }).catch(() => { if (!controller.signal.aborted) setFailed(true) })
    return () => controller.abort()
  }, [query, attempt])

  const loadOlder = async () => {
    const last = events?.at(-1)
    const controller = request.current
    if (!last || !controller) return
    setLoadingMore(true)
    setMoreFailed(false)
    const params = query()
    params.set('before_at', last.occurred_at)
    params.set('before_id', String(last.id))
    try {
      const page = await readPage(params, controller.signal)
      setEvents((current) => [...(current ?? []), ...page.events])
      setMore(page.more)
      // The button goes away on the last page; move focus to the first entry it brought.
      if (!page.more && page.events[0]) requestAnimationFrame(() => document.getElementById(`audit-${page.events[0].id}`)?.focus())
    } catch {
      if (!controller.signal.aborted) setMoreFailed(true)
    } finally {
      if (!controller.signal.aborted) setLoadingMore(false)
    }
  }

  const set = (name: keyof Filters) => (event: { target: { value: string } }) =>
    setFilters((current) => ({ ...current, [name]: event.target.value }))
  const narrowed = [type, action, actor, from, to].filter(Boolean).length
  const filtered = narrowed > 0 || Boolean(search) || Boolean(record)
  const clear = () => { setFilters(NO_FILTERS); setSearch(''); setRecord(null) }

  return (
    <div className="grid gap-3">
      <div className="audit-filters">
        <div className="grid min-w-0 gap-1.5">
          {/* The field is already named for assistive technology; this lines the one-row layout up with its neighbours. */}
          <span aria-hidden="true" className="audit-search-label">Search</span>
          <SearchField label="Search the audit log" placeholder="Name or person" value={filters.search} maxLength={100}
            onValueChange={(value) => setFilters((current) => ({ ...current, search: value }))} onClear={() => setSearch('')} />
        </div>
        <Button variant="outline" className="audit-filter-toggle" aria-expanded={filtersOpen} aria-controls="audit-filter-fields" onClick={() => setFiltersOpen(!filtersOpen)}>
          <SlidersHorizontal aria-hidden="true" />
          Filters{narrowed > 0 && ` (${narrowed})`}
        </Button>
        <div id="audit-filter-fields" className="audit-filter-fields" data-open={filtersOpen || undefined}>
          <Field label="Record">
            <NativeSelect value={type} onChange={set('record')}>
              <option value="">All</option>
              {AUDIT_RECORDS.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </NativeSelect>
          </Field>
          <Field label="Action">
            <NativeSelect value={action} onChange={set('action')}>
              <option value="">All</option>
              {AUDIT_ACTIONS.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </NativeSelect>
          </Field>
          <Field label="Person">
            <NativeSelect value={actor} onChange={set('actor')}>
              <option value="">Anyone</option>
              {actors.map((person) => <option key={person.id} value={person.id}>{auditPersonLabel(person.name, person.username)}</option>)}
            </NativeSelect>
          </Field>
          <Field label="From"><Input type="date" value={from} max={to || undefined} onChange={set('from')} /></Field>
          <Field label="To"><Input type="date" value={to} min={from || undefined} onChange={set('to')} /></Field>
        </div>
      </div>

      {record && (
        <div className="flex min-w-0 items-center gap-2">
          <p className="min-w-0 text-sm wrap-anywhere">Showing changes to <strong>{record.label}</strong></p>
          <Button variant="ghost" size="sm" onClick={() => setRecord(null)}><X aria-hidden="true" />Show all</Button>
        </div>
      )}

      {failed ? (
        <ErrorState title="Could not load the audit log" description="Check your connection and try again." onRetry={() => setAttempt(attempt + 1)} />
      ) : events === null ? (
        <AdminRecordsLoading label="Loading the audit log" />
      ) : events.length === 0 ? (
        filtered
          ? <EmptyState icon={History} title="No changes match" description="Try a different search or filter." actionLabel="Clear filters" onAction={clear} />
          : <EmptyState icon={History} title="No changes recorded since the log began" description="Changes to shows, lineups, groups, artists and venues appear here." />
      ) : (
        <>
          <div>
            {auditDays(events).map((day) => (
              <section key={day.day} aria-labelledby={`audit-day-${day.day}`}>
                <h3 id={`audit-day-${day.day}`} className="audit-day">{day.label}</h3>
                <ul className="audit-events">
                  {day.events.map((event) => <AuditEntry key={event.id} event={event} onShowRecord={setRecord} />)}
                </ul>
              </section>
            ))}
          </div>
          {moreFailed && <Alert tone="danger">Could not load older changes.</Alert>}
          {more && (
            <Button variant="outline" className="justify-self-center" loading={loadingMore} onClick={loadOlder}>Load older changes</Button>
          )}
        </>
      )}
    </div>
  )
}
