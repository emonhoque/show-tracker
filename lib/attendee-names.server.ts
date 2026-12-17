import 'server-only'
import type { SupabaseClient } from '@supabase/supabase-js'
import { selectAttendeeNames, type AttendeeNames } from '@/lib/attendee-names'

/**
 * The names that may be shown outside the application for one show (FT-0305; reused by the Discord reminder, FT-0306).
 *
 * Who is included is decided in the database, not here: `show_attendee_names` returns the members who are Going and have
 * not opted out of name sharing, in RSVP order, and nothing about anyone else. A member who opted out, a historical name
 * with no account and an inactive account are never returned, so none of them can reach a caller by mistake. This module
 * only shortens what comes back. It needs the caller's own signed-in client (the database checks membership); it returns
 * null when the read fails, which a caller treats as "no names".
 */
export async function readAttendeeNames(supabase: SupabaseClient, showId: string): Promise<AttendeeNames | null> {
  const { data, error } = await supabase.rpc('show_attendee_names', { p_show_id: showId })
  if (error || !Array.isArray(data)) return null
  const names = data.map((row: { display_name?: unknown }) => (typeof row.display_name === 'string' ? row.display_name : ''))
  return selectAttendeeNames(names)
}
