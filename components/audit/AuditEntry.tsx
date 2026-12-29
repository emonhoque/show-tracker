'use client'

import { Fragment, useId, useRef, useState } from 'react'
import Image from 'next/image'
import Link from '@/components/PressLink'
import { ArrowUpRight, ChevronDown } from 'lucide-react'
import { Alert } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import {
  auditActorName, auditFieldRows, auditHeadline, auditImportRows, auditLineupLines, auditTimetableLines, formatAuditClock, recordKey,
  type AuditChange, type AuditChanges, type AuditEvent, type AuditValue,
} from '@/lib/audit'
import { auditEntityGone, auditEntityLink } from '@/lib/audit-links'
import { readResponse } from '@/lib/read-response'
import './audit.css'

// One audit event: a sentence that opens into before-and-after values. Everything stored is rendered as plain text;
// logged links are never turned into anchors.

const RECORD_NOUN = {
  show: 'show', lineup: 'show', timetable: 'show', group: 'group', artist: 'artist', venue: 'venue', secret_badge: 'secret badge', badge_backfill: 'backfill', show_import: 'import', data_import: 'import', data_export: 'export',
  release: 'release', release_matching: 'setting', invitation: 'invitation',
  member_history: 'historical identity', account_consolidation: 'consolidation', discord_configuration: 'Discord setting', feature_setting: 'feature setting',
} as const

export interface AuditRecordRef { id: string; label: string }

function LoggedImage({ src }: { src: string }) {
  const [failed, setFailed] = useState(false)
  return failed
    ? <span className="text-muted-foreground">Image unavailable</span>
    : <Image unoptimized src={src} alt="Logged image" width={64} height={64} className="size-16 rounded-control object-cover" onError={() => setFailed(true)} />
}

function Value({ value }: { value: AuditValue }) {
  if (!value) return <span className="audit-empty">None</span>
  return 'image' in value ? <LoggedImage src={value.image} /> : <>{value.text}</>
}

function Fields({ change }: { change: AuditChange }) {
  const rows = auditFieldRows(change)
  const sides = change.operation === 'created' ? (['after'] as const)
    : change.operation === 'deleted' ? (['before'] as const) : (['before', 'after'] as const)
  const heading = { before: 'Before', after: 'After' }
  return (
    <dl className="audit-fields" data-sides={sides.length}>
      <div className="audit-field audit-field-head" aria-hidden="true">
        <dt>Field</dt>
        {sides.map((side) => <dd key={side}>{sides.length === 1 ? 'Value' : heading[side]}</dd>)}
      </div>
      {rows.map((row) => (
        <div key={row.field} className="audit-field" data-long={row.long || undefined}>
          <dt>{row.label}</dt>
          {/* A note replaces the values it explains: private text is never shown, and an unchanged-looking link says why. */}
          {row.before === null && row.after === null && row.note ? <dd className="audit-note">{row.note}</dd> : (
            <>
              {sides.map((side) => (
                <dd key={side} data-side={side}>
                  <span className="audit-side">{heading[side]}</span>
                  <Value value={row[side]} />
                </dd>
              ))}
              {row.note && <dd className="audit-note">{row.note}</dd>}
            </>
          )}
        </div>
      ))}
    </dl>
  )
}

function Lineup({ change }: { change: AuditChange }) {
  // A timetable change reads like a lineup change: what was added, removed and changed, the old value struck through.
  const lines = change.entity_type === 'timetable' ? auditTimetableLines(change) : auditLineupLines(change)
  return (
    <ul className="audit-lineup">
      {lines.map((line) => (
        <li key={line.key}>
          {line.parts.map((part, i) => (
            <Fragment key={i}>
              {typeof part === 'string' ? part : 'was' in part ? <del>{part.was}</del> : <ins>{part.now}</ins>}
            </Fragment>
          ))}
        </li>
      ))}
    </ul>
  )
}

function Detail({ event, onShowRecord }: { event: AuditEvent; onShowRecord?: (record: AuditRecordRef) => void }) {
  if (event.actor_kind === 'migration' && event.summary) {
    return (
      <table className="audit-counts">
        <thead><tr><th scope="col">Records</th><th scope="col">Created</th><th scope="col">Changed</th><th scope="col">Deleted</th></tr></thead>
        <tbody>
          {auditImportRows(event.summary).map((row) => (
            <tr key={row.label}><th scope="row">{row.label}</th><td>{row.created}</td><td>{row.updated}</td><td>{row.deleted}</td></tr>
          ))}
        </tbody>
      </table>
    )
  }
  // One block per record, its lineup under it.
  const records = new Map<string, AuditChange[]>()
  for (const change of event.changes) {
    const key = recordKey(change)
    records.set(key, [...(records.get(key) ?? []), change])
  }
  return (
    <>
      {[...records.entries()].map(([key, changes]) => {
        const first = changes[0]
        const noun = RECORD_NOUN[first.entity_type]
        // The record's current page, or a plain note when it is gone. Any change of the record may say so: the read marks them all alike.
        const link = changes.map(auditEntityLink).find(Boolean) ?? null
        const gone = !link && changes.some(auditEntityGone)
        return (
          <section key={key} className="audit-record">
            {changes.map((change) => (
              <Fragment key={change.entity_type}>
                <h4>
                  {change.entity_type === 'lineup' ? 'Lineup' : change.entity_type === 'timetable' ? 'Times' : `${noun[0].toUpperCase()}${noun.slice(1)} details`}
                  {records.size > 1 && ` · ${change.entity_label}`}
                </h4>
                {change.entity_type === 'lineup' || change.entity_type === 'timetable' ? <Lineup change={change} /> : <Fields change={change} />}
              </Fragment>
            ))}
            {(link || gone) && (
              <div className="audit-record-links">
                {link && (
                  <Button asChild variant="link" className="audit-history justify-self-start px-0">
                    <Link href={link.href}>{link.label}<ArrowUpRight aria-hidden="true" /></Link>
                  </Button>
                )}
                {gone && <p className="audit-gone">This {noun} is no longer available. What changed stays in this log.</p>}
              </div>
            )}
            {onShowRecord && first.entity_type !== 'badge_backfill' && !['show_import', 'data_import', 'data_export'].includes(first.entity_type) && (
              <Button variant="link" className="audit-history justify-self-start px-0" onClick={() => onShowRecord({ id: first.entity_id, label: first.entity_label })}>
                All changes to this {noun}
              </Button>
            )}
          </section>
        )
      })}
    </>
  )
}

/** The changes of a long event that did not come with the page, a part at a time as they are asked for. */
function useMoreChanges(event: AuditEvent, asked: Record<string, string | undefined>) {
  const [read, setRead] = useState<{ of: AuditEvent; changes: AuditChange[] }>({ of: event, changes: [] })
  const [state, setState] = useState<'idle' | 'loading' | 'failed'>('idle')
  const line = useRef<HTMLParagraphElement>(null)
  const changes = read.of === event ? [...event.changes, ...read.changes] : event.changes
  const left = (event.counts?.total ?? changes.length) - changes.length
  const load = async () => {
    setState('loading')
    const params = new URLSearchParams({ event: String(event.id), after: String(changes.length) })
    for (const [name, value] of Object.entries(asked)) if (value) params.set(name, value)
    try {
      const part = await readResponse<AuditChanges>(await fetch(`/api/audit/admin/changes?${params}`, { cache: 'no-store' }), 'Could not load the changes')
      setRead((current) => ({ of: event, changes: [...(current.of === event ? current.changes : []), ...part.changes] }))
      setState('idle')
      // The button goes away with the last part; the line above it takes the focus.
      if (!part.more) requestAnimationFrame(() => line.current?.focus())
    } catch {
      setState('failed')
    }
  }
  return { changes, left, state, line, load }
}

/** `asked`: the record or text the list is narrowed to; a long event shows what matches it first. */
export function AuditEntry({ event, defaultOpen = false, asked = {}, onShowRecord }: {
  event: AuditEvent
  defaultOpen?: boolean
  asked?: { entity?: string; search?: string }
  onShowRecord?: (record: AuditRecordRef) => void
}) {
  const [open, setOpen] = useState(defaultOpen)
  const { changes, left, state, line, load } = useMoreChanges(event, asked)
  const panelId = useId()
  const { title, detail, kind } = auditHeadline(event) // the title already says what was done; no separate label
  const meta = [auditActorName(event), event.actor_is_admin ? 'Administrator' : null, detail || null].filter(Boolean).join(' · ')
  return (
    <li className="audit-event" data-kind={kind}>
      <button type="button" id={`audit-${event.id}`} className="audit-summary focus-inset" aria-expanded={open} aria-controls={panelId} onClick={() => setOpen(!open)}>
        <time className="audit-time" dateTime={event.occurred_at}>{formatAuditClock(event.occurred_at)}</time>
        <span className="audit-text">
          <span className="audit-title">{title}</span>
          <span className="audit-meta">{meta}</span>
        </span>
        <ChevronDown aria-hidden="true" className="audit-chevron" />
      </button>
      <div id={panelId} className="audit-detail" hidden={!open}>
        {open && <Detail event={{ ...event, changes }} onShowRecord={onShowRecord} />}
        {open && event.counts && (
          <div className="mt-4 grid justify-items-center gap-2">
            {state === 'failed' && <Alert tone="danger">Could not load more changes.</Alert>}
            <p ref={line} tabIndex={-1} className="audit-record-line text-sm text-muted-foreground">Showing {left > 0 ? `${changes.length} of` : 'all'} {event.counts.total} changes</p>
            {left > 0 && <Button variant="outline" size="sm" loading={state === 'loading'} onClick={load}>Show more changes</Button>}
          </div>
        )}
      </div>
    </li>
  )
}
