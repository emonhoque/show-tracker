import 'server-only'
import { isAttended } from '@/lib/attendance'
import { CHECKLIST_BUILTIN_LABELS, type ChecklistBuiltin } from '@/lib/companion/checklist-lines'
import { byDate, clockOf, readOwn, SHOW, showWords, type JoinedShow, type ReadSection } from '@/lib/personal-export/own.server'
import type { Row } from '@/lib/personal-export/file'
import { statusLabel } from '@/lib/show-lifecycle-text'
import { getTicketProvider } from '@/lib/ticket-providers'
import { showClockOf } from '@/lib/time'
import { ACCESS_METHODS } from '@/lib/tickets'

interface OfShow { show_id: string; show: JoinedShow | null }
const ANSWERS: Record<string, string> = { going: 'Going', maybe: 'Maybe', not_going: 'Not going' }

export const readShowsSection: ReadSection = async (own) => {
  const ofShow = <T extends object>(table: string, columns: string) => readOwn<T & OfShow>(own, table, `show_id, ${columns}, ${SHOW}`, ['show_id'])
  const [answers, guests, tickets, details, reviews, arrivals, plans, checklist, favorites, attended] = await Promise.all([
    ofShow<{ status: string | null; updated_at: string | null }>('rsvps', 'status, updated_at'),
    readOwn<{ show_id: string; guests: number }>(own, 'rsvp_guests', 'show_id, guests', ['show_id']),
    ofShow<{ status: string }>('show_ticket_status', 'status'),
    ofShow<{ provider_override: string | null; access_method: string | null }>('show_ticket_private', 'provider_override, access_method'),
    ofShow<{ status: string; reviewed_at: string }>('attendance_reviews', 'status, reviewed_at'),
    ofShow<{ arrived_at: string }>('companion_arrivals', 'arrived_at'),
    readOwn<{ item_id: string; item: { label: string; stage: string | null; starts_at: string; show: JoinedShow | null } | null }>(own, 'companion_set_picks',
      `item_id, item:show_schedule_items(label, stage, starts_at, ${SHOW})`, ['item_id']),
    readOwn<{ id: string; builtin: ChecklistBuiltin | null; label: string | null; done: boolean } & OfShow>(own, 'companion_checklist_items', `id, builtin, label, done, ${SHOW}`, ['id']),
    // Set of the Night (FT-0391): the set as it read when chosen, whether or not it is still on the lineup.
    ofShow<{ label: string }>('sets_of_the_night', 'label'),
    own.attended,
  ])

  const shows = new Map<string, { show: JoinedShow; more: Record<string, Row[string]> }>()
  const add = <T extends OfShow>(rows: readonly T[], read: (row: T) => Record<string, Row[string]>) => {
    for (const row of rows) if (row.show) shows.set(row.show_id, { show: row.show, more: { ...shows.get(row.show_id)?.more, ...read(row) } })
  }
  add(answers, (row) => ({ answer: ANSWERS[row.status ?? ''] ?? null, answered_at: row.updated_at, attended: isAttended(row.show!, row.status, own.now) }))
  // Guests belong to an answer, not to a show, so they come without one.
  const going = new Map(answers.map((row) => [row.show_id, row.show]))
  add(guests.map((row) => ({ ...row, show: going.get(row.show_id) ?? null })), (row) => ({ guests: row.guests }))
  add(tickets, (row) => ({ ticket: row.status === 'secured' ? 'Secured' : 'Not yet' }))
  add(details, (row) => ({
    ticket_provider: row.provider_override && (getTicketProvider(row.provider_override)?.name ?? row.provider_override),
    ticket_access: ACCESS_METHODS.find((method) => method.value === row.access_method)?.label ?? null,
  }))
  add(reviews, (row) => ({ reviewed_at: row.reviewed_at }))
  add(arrivals, (row) => ({ arrived_at: row.arrived_at }))
  add(favorites, (row) => ({ set_of_the_night: row.label }))
  const seen = new Map(attended.map((fact) => [fact.id, (fact.people ?? []).map((artist) => artist.name)]))

  return {
    title: 'Shows',
    tables: [
      {
        key: 'shows', title: 'Your shows',
        columns: [{ key: 'show_id', label: 'Show id', id: true }, { key: 'date', label: 'Date' }, { key: 'time', label: 'Time' }, { key: 'show', label: 'Show' }, { key: 'status', label: 'Show status' }, { key: 'venue', label: 'Venue' }, { key: 'city', label: 'City' },
          { key: 'answer', label: 'Your answer' }, { key: 'answered_at', label: 'Answered', kind: 'moment' }, { key: 'guests', label: 'Guests' }, { key: 'attended', label: 'Attended' }, { key: 'artists_seen', label: 'Artists you saw' }, { key: 'set_of_the_night', label: 'Your Set of the Night' },
          { key: 'reviewed_at', label: 'Confirmed after the show', kind: 'moment' }, { key: 'arrived_at', label: 'Arrived', kind: 'moment' },
          { key: 'ticket', label: 'Ticket' }, { key: 'ticket_provider', label: 'Ticket from' }, { key: 'ticket_access', label: 'Ticket held as' }],
        rows: byDate([...shows].map(([id, { show, more }]) => ({ ...showWords(show), time: clockOf(show).time, status: statusLabel(show, false), venue: show.venue, city: show.city, attended: false, artists_seen: seen.get(id) ?? [], ...more }))),
      },
      {
        key: 'planned_sets', title: 'Sets you planned', columns: [{ key: 'show_id', label: 'Show id', id: true }, { key: 'date', label: 'Date' }, { key: 'time', label: 'Time' }, { key: 'show', label: 'Show' }, { key: 'set', label: 'Set' }, { key: 'stage', label: 'Stage' }],
        rows: byDate(plans.flatMap(({ item }) => (item?.show ? [{ ...showWords(item.show), ...showClockOf(item.starts_at, item.show.place?.time_zone), set: item.label, stage: item.stage }] : []))),
      },
      {
        key: 'checklists', title: 'Your checklists', columns: [{ key: 'show_id', label: 'Show id', id: true }, { key: 'date', label: 'Date' }, { key: 'show', label: 'Show' }, { key: 'item', label: 'To do' }, { key: 'done', label: 'Done' }],
        rows: byDate(checklist.filter((row) => row.show).map((row) => ({ ...showWords(row.show), item: row.builtin ? CHECKLIST_BUILTIN_LABELS[row.builtin] ?? row.builtin : row.label, done: row.done }))),
      },
    ],
  }
}
