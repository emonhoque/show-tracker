'use client'

import { Fragment, useId, useState } from 'react'
import Image from 'next/image'
import Link from '@/components/PressLink'
import { ArrowUpRight, ChevronDown } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  auditActorName, auditFieldRows, auditFigures, auditHeadline, auditImportRows, auditLineupLines, auditTimetableLines, formatAuditClock, formatAuditShowDate, recordKey,
  type AuditChange, type AuditEvent, type AuditValue,
} from '@/lib/audit'
import { permissionLabel } from '@/lib/permissions'
import { auditEntityGone, auditEntityLink } from '@/lib/audit-links'
import './audit.css'

// One audit event: a sentence that opens into before-and-after values. Everything stored is rendered as plain text;
// logged links are never turned into anchors.

const RECORD_NOUN = {
  show: 'show', lineup: 'show', timetable: 'show', group: 'group', artist: 'artist', venue: 'venue', secret_badge: 'secret badge', badge_backfill: 'backfill', show_import: 'import', data_import: 'import', data_export: 'export',
  release: 'release', release_matching: 'setting', invitation: 'invitation',
  member_history: 'historical identity', account_consolidation: 'consolidation', discord_configuration: 'Discord setting', feature_setting: 'feature setting',
  feature_access: 'member', member_permissions: 'member', administrator: 'member', correction: 'correction', account: 'member', account_appeal: 'member',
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

/** `head`: the column names stand once per entry, over its first comparison; every value names its side for a screen reader. */
function Fields({ change, head }: { change: AuditChange; head: boolean }) {
  const rows = auditFieldRows(change)
  const sides = change.operation === 'created' ? (['after'] as const)
    : change.operation === 'deleted' ? (['before'] as const) : (['before', 'after'] as const)
  const heading = { before: 'Before', after: 'After' }
  return (
    <dl className="audit-fields" data-sides={sides.length}>
      {head && sides.length > 1 && (
        <div className="audit-field audit-field-head" aria-hidden="true">
          <dt>Field</dt>
          {sides.map((side) => <dd key={side}>{heading[side]}</dd>)}
        </div>
      )}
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

/** A lineup and a timetable read as a list of what changed; everything else as fields. */
const isList = (change: AuditChange) => change.entity_type === 'lineup' || change.entity_type === 'timetable'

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
  // One block per record, its lineup under it. What a run counted is a line of figures above the records it changed, not one of them.
  const records = new Map<string, AuditChange[]>()
  const figures = event.changes.map((change) => ({ id: change.entity_id, rows: auditFigures(change) })).filter(({ rows }) => rows !== null)
  for (const change of event.changes) {
    if (auditFigures(change)) continue
    const key = recordKey(change)
    records.set(key, [...(records.get(key) ?? []), change])
  }
  const several = records.size > 1
  const compared = event.changes.find((change) => !auditFigures(change) && !isList(change))
  return (
    <>
      {figures.map(({ id, rows }) => (
        <dl key={id} className="audit-figures">
          {rows!.map(({ label, value }) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}
        </dl>
      ))}
      {[...records.entries()].map(([key, changes]) => {
        const first = changes[0]
        const noun = RECORD_NOUN[first.entity_type]
        // The record's current page, or a plain note when it is gone. Any change of the record may say so: the read marks them all alike.
        const link = changes.map(auditEntityLink).find(Boolean) ?? null
        const gone = !link && changes.some(auditEntityGone)
        const noted = [`${noun[0].toUpperCase()}${noun.slice(1)}`, formatAuditShowDate(/^\d{4}-\d{2}-\d{2}$/.test(first.entity_detail ?? '') ? first.entity_detail : null)].filter(Boolean).join(' · ')
        return (
          <section key={key} className="audit-record" aria-label={several ? first.entity_label : undefined}>
            {several && <h4>{first.entity_label} <span>{noted}</span></h4>}
            {changes.map((change) => (
              <Fragment key={change.entity_type}>
                {/* The entry's own title names a single record already, so only its lineup and its times are named again. */}
                {isList(change) ? <h5>{change.entity_type === 'lineup' ? 'Lineup' : 'Times'}</h5> : null}
                {isList(change) ? <Lineup change={change} /> : <Fields change={change} head={change === compared} />}
              </Fragment>
            ))}
            {gone && <p className="audit-gone">This {noun} is no longer available. What changed stays in this log.</p>}
            {(link || onShowRecord) && (
              <div className="audit-record-links">
                {link && (
                  <Button asChild variant="link" size="sm" className="audit-history px-0">
                    <Link href={link.href}>{link.label}<ArrowUpRight aria-hidden="true" /></Link>
                  </Button>
                )}
                {onShowRecord && (
                  <Button variant="link" size="sm" className="audit-history px-0" onClick={() => onShowRecord({ id: first.entity_id, label: first.entity_label })}>
                    All changes to this {noun}
                  </Button>
                )}
              </div>
            )}
          </section>
        )
      })}
    </>
  )
}

export function AuditEntry({ event, defaultOpen = false, onShowRecord }: {
  event: AuditEvent
  defaultOpen?: boolean
  onShowRecord?: (record: AuditRecordRef) => void
}) {
  const [open, setOpen] = useState(defaultOpen)
  const panelId = useId()
  const { title, detail, kind } = auditHeadline(event) // the title already says what was done; no separate label
  const meta = [auditActorName(event), event.actor_is_admin ? 'Administrator' : event.permission ? permissionLabel(event.permission) : null, detail || null].filter(Boolean).join(' · ')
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
        {open && <Detail event={event} onShowRecord={onShowRecord} />}
      </div>
    </li>
  )
}
