// Direct navigation from an audit entry to the record it changed (FT-0326). Links use the record's stable id, so they survive a
// rename; the show, group, artist and venue pages each accept the UUID and redirect to the current readable address. Pure and
// client-safe. Only records that have a page of their own are linked: releases, invitations, badges and the like are managed
// from their administration lists, which cannot be opened to one record by id, so their entries say nothing extra.
import type { AuditChange, AuditEvent } from '@/lib/audit'

type Linked = 'show' | 'group' | 'artist' | 'venue'
const LINKED: Partial<Record<AuditChange['entity_type'], Linked>> = {
  show: 'show', lineup: 'show', timetable: 'show', group: 'group', artist: 'artist', venue: 'venue',
}
const PAGE: Record<Linked, { base: string; label: string; noun: string; table: string }> = {
  show: { base: '/shows', label: 'Open show', noun: 'show', table: 'shows' },
  group: { base: '/series', label: 'Open group', noun: 'group', table: 'show_series' },
  artist: { base: '/artists', label: 'Open artist', noun: 'artist', table: 'artists' },
  venue: { base: '/venues', label: 'Open venue', noun: 'venue', table: 'venues' },
}
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export interface AuditLink { href: string; label: string; noun: string }

/**
 * Where an entry's record lives now. Null when the record has no page of its own, was deleted by this very change, or is known
 * to be gone (`entity_present === false`, set by the read route). A record whose presence could not be checked is still linked:
 * the page itself answers "doesn't exist" for a missing one.
 */
export function auditEntityLink(change: Pick<AuditChange, 'entity_type' | 'entity_id' | 'operation' | 'entity_present'>): AuditLink | null {
  const kind = LINKED[change.entity_type]
  if (!kind || !UUID.test(change.entity_id) || change.operation === 'deleted' || change.entity_present === false) return null
  const page = PAGE[kind]
  return { href: `${page.base}/${change.entity_id}`, label: page.label, noun: page.noun }
}

/** True for a record that has a page of its own and is known to be gone (deleted by this or a later change, or unreadable now). */
export function auditEntityGone(change: Pick<AuditChange, 'entity_type' | 'operation' | 'entity_present'>): boolean {
  return Boolean(LINKED[change.entity_type]) && (change.operation === 'deleted' || change.entity_present === false)
}

/** The ids on a page of events that the read route should check, by table. */
export function auditLinkedIds(events: readonly AuditEvent[]): Record<string, string[]> {
  const ids: Record<string, Set<string>> = {}
  for (const event of events) {
    for (const change of event.changes) {
      const kind = LINKED[change.entity_type]
      if (!kind || change.operation === 'deleted' || !UUID.test(change.entity_id)) continue
      ;(ids[PAGE[kind].table] ??= new Set()).add(change.entity_id)
    }
  }
  return Object.fromEntries(Object.entries(ids).map(([table, set]) => [table, [...set]]))
}

/** The events with `entity_present` set on every linkable change, from the ids found for each table. A table not in `found` is left unchecked. */
export function markPresent(events: readonly AuditEvent[], found: Readonly<Record<string, ReadonlySet<string>>>): AuditEvent[] {
  return events.map((event) => ({
    ...event,
    changes: event.changes.map((change) => {
      const kind = LINKED[change.entity_type]
      const present = kind ? found[PAGE[kind].table] : undefined
      return present && change.operation !== 'deleted' ? { ...change, entity_present: present.has(change.entity_id) } : change
    }),
  }))
}
