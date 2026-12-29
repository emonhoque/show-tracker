// Putting existing shows into a group (FT-0162), which only administrators do. A show is in one group at a time, so adding one that is in
// another group moves it. The server never does that unasked: it answers with the shows that would move and what stays behind, the
// administrator confirms, and only those move, only from the group they were confirmed from. Client-safe; the routes are
// app/api/series/[id]/shows and app/api/shows/[id].
import { hasShowStarted } from '@/lib/attendance'
import { festivalEditions } from '@/lib/show-lifecycle'
import type { SeriesType } from '@/lib/types'

export interface GroupName { id: string; name: string; type: SeriesType | null }
export interface MovingShow { id: string; title: string; group: GroupName }

/** What the server asks before a show leaves a group: `to` is null where it would be in none, `notes` is what does not go with it. */
export interface MoveQuestion { moving: MovingShow[]; to: GroupName | null; notes: string[] }

/** For everybody who may not change it. */
export const GROUP_ADMINISTRATORS = 'Only administrators can change the group of an existing show.'

/** A confirmed move, as it is sent. */
export interface ShowMove { show_id: string; from: string }

export type AddToGroupResult =
  | { status: 'added'; added: number }
  /** Nothing was changed: these shows are in other groups. */
  | { status: 'confirm'; question: MoveQuestion }

/** Adds shows to a group; `moves` are the ones the member has confirmed. Throws with the server's own words when it refuses. */
export async function addShowsToGroup(groupId: string, showIds: readonly string[], moves: readonly ShowMove[] = []): Promise<AddToGroupResult> {
  const response = await fetch(`/api/series/${groupId}/shows`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ show_ids: showIds, ...(moves.length ? { moves } : {}) }),
  })
  const body = await response.json().catch(() => ({})) as { error?: string; added?: number } & Partial<MoveQuestion>
  if (response.status === 409 && body.moving?.length) return { status: 'confirm', question: { moving: body.moving, to: body.to ?? null, notes: body.notes ?? [] } }
  if (!response.ok) throw new Error(body.error || 'Could not add the shows')
  return { status: 'added', added: body.added ?? showIds.length }
}

export const addedText = (count: number) => (count === 0 ? 'Already in the group' : `${count} ${count === 1 ? 'show' : 'shows'} added`)

interface Day { id: string; title: string; date_time: string }

/**
 * What belongs to a festival and not to its days, so it does not go with a show: said before the show leaves. Everything recorded on the
 * show itself (answers, tickets, day expenses, timetable, plans, reviews, Journal cards) goes with it, and an earned badge keeps its date
 * (lib/achievements/corrections.ts), so neither needs a word. `days` are all days of the festival now.
 */
export function leavingNotes(group: GroupName, days: readonly Day[], leaving: readonly Day[], now: Date = new Date()): string[] {
  if (group.type !== 'festival') return []
  const gone = new Set(leaving.map((show) => show.id))
  const notes = [`Whole-festival expenses, the festival guide and the festival color stay with “${group.name}”.`]
  if (days.every((day) => gone.has(day.id))) {
    notes.push(`“${group.name}” has no days left. Its whole-festival expenses are kept, and count in All time only until it has a day again.`)
  } else if (openEditions(days, now).some((edition) => gone.has(edition[0].id) && edition.some((day) => !gone.has(day.id)))) {
    notes.push(`Members’ checklists for “${group.name}” are kept on its first day and go with it. The next day starts a new one.`)
  }
  return notes
}

/** The other side: a show that becomes a festival's new first day takes the place its checklists are kept on. */
export function arrivingNotes(group: GroupName, days: readonly Day[], arriving: readonly Day[], now: Date = new Date()): string[] {
  if (group.type !== 'festival') return []
  const fresh = new Set(arriving.map((day) => day.id))
  const first = openEditions([...days.filter((day) => !fresh.has(day.id)), ...arriving], now).find((edition) => fresh.has(edition[0].id) && edition.some((day) => !fresh.has(day.id)))?.[0]
  return first ? [`“${first.title}” becomes the first day of “${group.name}”. Festival checklists are kept on the first day, so members start a new one there. What they wrote stays on the day that was first.`] : []
}

/** The editions that are not over: an old one's checklists have done their work. */
const openEditions = (days: readonly Day[], now: Date) => festivalEditions(days).filter((edition) => !hasShowStarted(edition[edition.length - 1].date_time, now))
