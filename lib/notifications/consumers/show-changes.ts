import { createHash } from 'node:crypto'
import { dedupKey, type NotificationRequest } from '@/lib/notifications/request'
import { produce } from '@/lib/notifications/engine'
import type { DueEvent, NotificationStore } from '@/lib/notifications/store'
import { hasShowStarted } from '@/lib/attendance'
import { showChangeContent, type ShowSnapshot } from '@/lib/notifications/templates'

/*
 * Consumer: a show that has not started changed its start, venue or city, or was postponed, cancelled or put back. The database trigger (private.record_show_change)
 * wrote an outbox event in the transaction of the edit; this turns the events into notifications for the members who said
 * they are going or might go.
 *
 * What counts as a show change: the lifecycle status (FT-0293), the start instant, the venue or the city of an upcoming show. Not
 * a title, poster, lineup, ticket or note edit, and not any edit to a show that has started: an administrator who records years
 * later that a show was cancelled corrects history, which is no news. A cancelled show is news once; what is edited on it after that is not.
 *
 * Several edits close together are one notice: events wait 10 minutes in the outbox, and the earliest previous values of a
 * show are compared with the show as it is now. If the show is back where it started there is nothing to say. The dedup key
 * names the resulting state, so reprocessing never notifies twice. A show that leaves a state and returns to it later is news again:
 * then the key also names the event, because the newest notice about the show says something else.
 *
 * Each show is closed on its own as soon as its members were told, so one that fails keeps only its own events for the next run.
 *
 * An event older than three days is no longer news: it is handled without a notice. That keeps a scheduler that was switched off
 * for a while from announcing, on its first run, edits nobody remembers.
 */

const URGENT_WITHIN_MS = 6 * 3_600_000
const STALE_AFTER_MS = 3 * 24 * 3_600_000

export interface ShowChangeSummary {
  events: number
  shows: number
  /** Shows whose edits cancelled each other out, were deleted, or had already started. */
  quiet: number
  notified: number
  /** Events too old to announce, handled without a notice. */
  stale: number
}

const same = (a: string, b: string) => new Date(a).getTime() === new Date(b).getTime()

export async function processShowChanges(store: NotificationStore, now: Date = new Date()): Promise<ShowChangeSummary> {
  const due = (await store.readEvents(50)).filter((event): event is DueEvent & { subject_id: string } => event.kind === 'show.changed' && !!event.subject_id)
  const events = due.filter((event) => now.getTime() - new Date(event.created_at).getTime() <= STALE_AFTER_MS)
  const stale = due.filter((event) => !events.includes(event))
  const summary: ShowChangeSummary = { events: due.length, shows: 0, quiet: 0, notified: 0, stale: stale.length }
  if (stale.length) await store.completeEvents(stale.map((event) => event.id))
  if (!events.length) return summary

  const bySubject = new Map<string, Array<DueEvent & { subject_id: string }>>()
  for (const event of events) bySubject.set(event.subject_id, [...(bySubject.get(event.subject_id) ?? []), event])
  const shows = await store.shows([...bySubject.keys()])

  let failure: unknown = null
  const handle = async (showId: string, group: Array<DueEvent & { subject_id: string }>) => {
    const current = shows.get(showId)
    const first = group[0].payload as Partial<ShowSnapshot>
    const over = !!current && hasShowStarted(current.date_time, now)
    // Members who were told that a show is postponed wait for its new date, and hear that there will be none, also after the old date has
    // passed. One that was only marked postponed after its date is history, and so is cancelling it.
    const waited = first.lifecycle_status === 'postponed' && current?.lifecycle_status === 'cancelled'
      && !!first.lifecycle_changed_at && !!first.date_time && new Date(first.lifecycle_changed_at) < new Date(first.date_time)
    if (!current || (over && !waited)) { summary.quiet += 1; return }
    const before: Partial<ShowSnapshot> = {}
    if (typeof first.date_time === 'string' && !same(first.date_time, current.date_time)) before.date_time = first.date_time
    // An event of before the status existed does not mention it.
    if (first.lifecycle_status !== undefined && first.lifecycle_status !== (current.lifecycle_status ?? null)) before.lifecycle_status = first.lifecycle_status
    if (typeof first.venue === 'string' && first.venue !== current.venue) before.venue = first.venue
    if (typeof first.city === 'string' && first.city !== current.city) before.city = first.city
    if (!Object.keys(before).length || (current.lifecycle_status === 'cancelled' && before.lifecycle_status === undefined)) { summary.quiet += 1; return }

    const editors = new Set(group.map((event) => event.actor_id).filter((id): id is string => !!id))
    const audience = (await store.showAudience(showId)).filter((member) => !editors.has(member.user_id))
    // The reminders created for the old time are obsolete; the reminder step creates the new ones from the new time.
    await store.withdrawScheduled(`show:${showId}`, ['show.reminder'], now)
    const state = createHash('sha256').update(JSON.stringify([new Date(current.date_time).getTime(), current.venue, current.city,
      // Cancelled, restored and cancelled again is told each time; a show whose status never changed keeps the key it always had.
      ...(current.lifecycle_changed_at ? [current.lifecycle_status ?? null, new Date(current.lifecycle_changed_at).getTime()] : [])])).digest('hex').slice(0, 16)
    // Urgent is only what can still keep somebody from setting out: never a show whose planned date has passed.
    const urgent = !over && ((before.lifecycle_status !== undefined && current.lifecycle_status === 'cancelled') || new Date(current.date_time).getTime() - now.getTime() < URGENT_WITHIN_MS)
    const known = dedupKey('show-changed', showId, state)
    const latest = await store.latestKey(`show:${showId}`, 'show.changed')
    const key = latest?.startsWith(known) ? latest : latest ? dedupKey('show-changed', showId, state, group[0].id) : known
    const requests: NotificationRequest[] = audience.map((member) => {
      const content = showChangeContent(before, current, member.status)
      return {
        userId: member.user_id, category: 'show_changes', kind: 'show.changed', url: `/shows/${showId}`, topic: `show:${showId}`,
        dedupKey: key, urgent, ...content,
      }
    })
    summary.notified += (await produce(store, requests, now)).created
  }
  for (const [showId, group] of bySubject) {
    summary.shows += 1
    try {
      await handle(showId, group)
      await store.completeEvents(group.map((event) => event.id))
    } catch (error) {
      failure ??= error
    }
  }
  if (failure) throw failure
  return summary
}
