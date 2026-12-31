import 'server-only'
import type { LifecycleStatus } from '@/lib/show-lifecycle'
import type { SupabaseClient } from '@supabase/supabase-js'
import type { AttendedFact } from '@/lib/goals'
import type { Row, Section } from '@/lib/personal-export/file'
import { showClockOf } from '@/lib/time'
import { readAll } from '@/lib/statistics-read'

/** What every section gets: the member's own session, their id from that session, and the shows they attended. */
export interface Own { db: SupabaseClient; userId: string; now: Date; attended: Promise<AttendedFact[]> }
export type ReadSection = (own: Own) => Promise<Section>

/**
 * Every row of one table that belongs to the member. All reads of member data in an export go through here.
 *
 * Row-level security alone is not enough: answers, guests, ticket status, planned sets and arrivals of all members can be read by every
 * member. So the member's id is always part of the question. `columns` may join shared records (a show, venue, artist, group, set), never
 * another table with rows of members (tests/db/features/personal-export-database.mjs checks both).
 */
export function readOwn<T>({ db, userId }: Pick<Own, 'db' | 'userId'>, table: string, columns: string, order: readonly [string, ...string[]]): Promise<T[]> {
  return readAll<T>((from, to) => {
    let query = db.from(table).select(columns, { count: 'exact' }).eq('user_id', userId)
    for (const column of order) query = query.order(column)
    return query.range(from, to).overrideTypes<T[], { merge: false }>()
  }, (row) => order.map((column) => (row as Record<string, unknown>)[column]).join('|'))
}

export interface JoinedShow { id: string; title: string; date_time: string; lifecycle_status: LifecycleStatus | null; venue: string | null; city: string | null; place: { time_zone: string | null } | null }
/** The show a row belongs to. It is null for a show in the recycling bin, whose rows nobody sees. */
export const SHOW = 'show:shows(id, title, date_time, lifecycle_status, venue, city, place:venues(time_zone))'
/** Day and time on the venue's own clock. */
export const clockOf = (show: JoinedShow) => showClockOf(show.date_time, show.place?.time_zone)
export const showWords = (show: JoinedShow | null): Row => ({ show_id: show?.id ?? null, date: show && clockOf(show).date, show: show?.title ?? null })

/** Oldest first, by the day the show was. */
export const byDate = <T extends Row>(rows: T[]): T[] => rows.sort((a, b) => `${a.date ?? ''} ${a.time ?? ''}`.localeCompare(`${b.date ?? ''} ${b.time ?? ''}`))
