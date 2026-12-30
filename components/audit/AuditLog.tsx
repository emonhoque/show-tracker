'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { History, ListFilter, X } from 'lucide-react'
import { AdminRecordsLoading, AdminWorkspaceLayout } from '@/components/AdminWorkspace'
import { AuditEntry, type AuditRecordRef } from '@/components/audit/AuditEntry'
import { Alert } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { ChipGroup, FilterChip } from '@/components/ui/chip'
import { Field } from '@/components/ui/form'
import { Input } from '@/components/ui/input'
import { SearchField } from '@/components/ui/search-field'
import { NativeSelect } from '@/components/ui/select'
import { EmptyState, ErrorState } from '@/components/ui/state-panel'
import { useLoad } from '@/lib/hooks/use-load'
import { useReturnedScroll, useReturnMemory } from '@/lib/navigation-history'
import { useRememberedIn } from '@/lib/page-memory'
import { readResponse } from '@/lib/read-response'
import { AUDIT_ACTIONS, AUDIT_EXCLUDE_MAX, AUDIT_RECORDS, auditDays, auditPersonLabel, type AuditPage, type AuditPerson } from '@/lib/audit'
import './audit.css'

const NO_FILTERS = { search: '', record: '', action: '', actor: '', from: '', to: '' }
type Filters = typeof NO_FILTERS

async function readPage(params: URLSearchParams, signal: AbortSignal): Promise<AuditPage> {
  return readResponse<AuditPage>(await fetch(`/api/audit/admin?${params}`, { cache: 'no-store', signal }), 'Could not load the audit log')
}

/** `opened`: one import, from the history of Import & Export, or one record, from Access Management: its changes only. */
export interface OpenedRecord { id: string; of: 'import' | 'record' }
export default function AuditLogAdmin({ opened }: { opened?: OpenedRecord }) {
  return (
    <AdminWorkspaceLayout section="audit-log" title="Audit Log" description="Who changed what, and when.">
      <AuditLog start={opened} />
    </AdminWorkspaceLayout>
  )
}

function AuditLog({ start }: { start?: OpenedRecord }) {
  const memory = useReturnMemory('admin:audit')
  const [filters, setFilters] = useRememberedIn<Filters>(memory, 'filters', NO_FILTERS)
  const [search, setSearch] = useState(filters.search.trim())
  const [record, setRecord] = useRememberedIn<AuditRecordRef | null>(memory, 'record', null)
  // The address names it only until the list is widened again; it wins over what was remembered.
  const [opened, setOpened] = useState(start ?? null)
  const [filtersOpen, setFiltersOpen] = useRememberedIn(memory, 'filtersOpen', false)
  const [actors, setActors] = useState<AuditPerson[]>([])
  /** FT-0242: people whose changes are hidden from the list. Display only; the log itself is unchanged. */
  const [hidden, setHidden] = useRememberedIn<string[]>(memory, 'hidden', [])
  const [loadingMore, setLoadingMore] = useState(false)
  const [moreFailed, setMoreFailed] = useState(false)
  const older = useRef<AbortController | null>(null)
  const searchField = useRef<HTMLInputElement>(null)
  const recordLine = useRef<HTMLParagraphElement>(null)
  /** One record's changes replace the list, so the button that asked for them is gone: its line takes the focus. */
  const showRecord = (next: AuditRecordRef) => { setRecord(next); setOpened(null); requestAnimationFrame(() => recordLine.current?.focus()) }
  const showAll = () => { setRecord(null); setOpened(null); searchField.current?.focus() }

  useEffect(() => {
    const timer = setTimeout(() => setSearch(filters.search.trim()), 300)
    return () => clearTimeout(timer)
  }, [filters.search])

  const { record: type, action, actor, from, to } = filters
  const only = opened ? { id: opened.id, label: opened.of === 'import' ? 'one import' : 'one record' } : record
  const entity = only?.id
  const query = useCallback(() => {
    const params = new URLSearchParams()
    for (const [key, value] of Object.entries({ search, record: type, action, actor, from, to, entity })) {
      if (value) params.set(key, value)
    }
    if (hidden.length > 0) params.set('exclude_actors', hidden.join(','))
    return params
  }, [search, type, action, actor, from, to, entity, hidden])

  // A change of filter replaces the list; a response for an older filter is abandoned, and so is a request for older changes.
  const read = useCallback(async (signal: AbortSignal) => {
    const page = await readPage(query(), signal)
    if (page.actors) setActors(page.actors)
    return page
  }, [query])
  const { load, reload, setData } = useLoad(read)
  useReturnedScroll(memory, load.phase === 'ready')
  const [shownRead, setShownRead] = useState(() => read)
  if (shownRead !== read) {
    setShownRead(() => read)
    setMoreFailed(false)
    setLoadingMore(false)
  }
  useEffect(() => () => older.current?.abort(), [read])

  const loadOlder = async () => {
    const last = load.phase === 'ready' ? load.data.events.at(-1) : undefined
    if (!last) return
    const controller = new AbortController()
    older.current = controller
    setLoadingMore(true)
    setMoreFailed(false)
    const params = query()
    params.set('before_at', last.occurred_at)
    params.set('before_id', String(last.id))
    try {
      const page = await readPage(params, controller.signal)
      setData((current) => ({ ...current, events: [...current.events, ...page.events], more: page.more }))
      // The button goes away on the last page; move focus to the first entry it brought.
      if (!page.more && page.events[0]) requestAnimationFrame(() => document.getElementById(`audit-${page.events[0].id}`)?.focus())
    } catch {
      if (!controller.signal.aborted) setMoreFailed(true)
    } finally {
      if (!controller.signal.aborted) setLoadingMore(false)
    }
  }

  /** An address holds an id only; the log says what the record is called. */
  const openedLabel = opened?.of === 'record' && load.phase === 'ready' ? load.data.events.flatMap(({ changes }) => changes).find((change) => change.entity_id === opened.id)?.entity_label : undefined

  const set = (name: keyof Filters) => (event: { target: { value: string } }) =>
    setFilters((current) => ({ ...current, [name]: event.target.value }))
  const narrowed = [type, action, actor, from, to].filter(Boolean).length + (hidden.length > 0 ? 1 : 0)
  const filtered = narrowed > 0 || Boolean(search) || Boolean(only)
  const clear = () => { setFilters(NO_FILTERS); setSearch(''); setRecord(null); setOpened(null); setHidden([]) }
  const personName = (id: string) => {
    const person = actors.find((candidate) => candidate.id === id)
    return person ? auditPersonLabel(person.name, person.username) : 'Unknown person'
  }

  return (
    <div className="grid gap-3">
      <div className="audit-filters">
        <div className="grid min-w-0 gap-1.5">
          {/* The field is already named for assistive technology; this lines the one-row layout up with its neighbours. */}
          <span aria-hidden="true" className="audit-search-label">Search</span>
          <SearchField ref={searchField} label="Search the audit log" placeholder="Name or person" value={filters.search} maxLength={100}
            onValueChange={(value) => setFilters((current) => ({ ...current, search: value }))} onClear={() => setSearch('')} />
        </div>
        <Button variant="outline" className="audit-filter-toggle" aria-expanded={filtersOpen} aria-controls="audit-filter-fields" onClick={() => setFiltersOpen(!filtersOpen)}>
          <ListFilter aria-hidden="true" />
          Filters{narrowed > 0 && <span className="admin-filters-count"><span className="sr-only"> (</span>{narrowed}<span className="sr-only"> on)</span></span>}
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
              {actors.filter((person) => !hidden.includes(person.id)).map((person) => <option key={person.id} value={person.id}>{auditPersonLabel(person.name, person.username)}</option>)}
            </NativeSelect>
          </Field>
          <Field label="From"><Input type="date" value={from} max={to || undefined} onChange={set('from')} /></Field>
          <Field label="To"><Input type="date" value={to} min={from || undefined} onChange={set('to')} /></Field>
          {actors.length > 1 && (
            <div className="audit-filter-people">
              <p id="audit-hide-people">Hide changes by{hidden.length >= AUDIT_EXCLUDE_MAX ? ` (up to ${AUDIT_EXCLUDE_MAX} people)` : ''}</p>
              <ChipGroup label="Hide changes by">
                {actors.filter((person) => person.id !== actor).map((person) => {
                  const off = hidden.includes(person.id)
                  return (
                    <FilterChip key={person.id} selected={off} disabled={!off && hidden.length >= AUDIT_EXCLUDE_MAX}
                      onClick={() => setHidden((current) => (off ? current.filter((other) => other !== person.id) : [...current, person.id]))}>
                      {auditPersonLabel(person.name, person.username)}
                    </FilterChip>
                  )
                })}
              </ChipGroup>
            </div>
          )}
        </div>
      </div>

      {hidden.length > 0 && (
        <ChipGroup label="Hidden people">
          {hidden.map((id) => (
            <FilterChip key={id} selected onClick={() => setHidden((current) => current.filter((other) => other !== id))} aria-label={`Show changes by ${personName(id)} again`}>
              Hiding {personName(id)}<X aria-hidden="true" className="size-3.5" />
            </FilterChip>
          ))}
        </ChipGroup>
      )}

      {only && (
        <div className="flex min-w-0 items-center gap-2">
          <p ref={recordLine} tabIndex={-1} className="audit-record-line min-w-0 text-sm wrap-anywhere">Showing changes {opened?.of === 'import' ? 'of' : 'to'} <strong>{openedLabel ?? only.label}</strong></p>
          <Button variant="ghost" size="sm" onClick={showAll}><X aria-hidden="true" />Show all</Button>
        </div>
      )}

      {load.phase === 'error' ? (
        <ErrorState title="Could not load the audit log" description="Check your connection and try again." onRetry={reload} />
      ) : load.phase === 'loading' ? (
        <AdminRecordsLoading label="Loading the audit log" />
      ) : load.data.events.length === 0 ? (
        filtered
          ? <EmptyState plain icon={History} title="No changes match" description="Try a different search or filter." actionLabel="Clear filters" onAction={clear} />
          : <EmptyState icon={History} title="No changes recorded since the log began" description="Changes to shows, lineups, set times, groups, artists, venues, and member accounts and identities appear here." />
      ) : (
        <>
          <div>
            {auditDays(load.data.events).map((day) => (
              <section key={day.day} aria-labelledby={`audit-day-${day.day}`}>
                <h3 id={`audit-day-${day.day}`} className="audit-day">{day.label}</h3>
                <ul className="audit-events">
                  {day.events.map((event) => <AuditEntry key={event.id} event={event} onShowRecord={showRecord} />)}
                </ul>
              </section>
            ))}
          </div>
          {moreFailed && <Alert tone="danger">Could not load older changes.</Alert>}
          {load.data.more && (
            <Button variant="outline" className="justify-self-center" loading={loadingMore} onClick={loadOlder}>Load older changes</Button>
          )}
        </>
      )}
    </div>
  )
}
