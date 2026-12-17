import 'server-only'
import type { SupabaseClient } from '@supabase/supabase-js'
import { selectAttendeeNames, type AttendeeNames } from '@/lib/attendee-names'

/**
 * The names that may be shown outside the application for one show (FT-0305; the same rules serve the Discord reminder, FT-0306).
 *
 * Who is named is decided in the database, not here: `show_attendee_summary` returns how many active members are Going (members
 * who opted out of name sharing counted, anonymously) and the display names of those who have not opted out, in RSVP order.
 * A member who opted out, a historical name with no account and an inactive account are never named, so none of them can
 * reach a caller by mistake. This module only shortens what comes back and works out the "+N more" (Going count minus the
 * names shown). It needs the caller's own signed-in client (the database checks membership); it returns null when the read
 * fails, which a caller treats as "no names".
 */
export async function readAttendeeNames(supabase: SupabaseClient, showId: string): Promise<AttendeeNames | null> {
  const { data, error } = await supabase.rpc('show_attendee_summary', { p_show_id: showId })
  const row = Array.isArray(data) ? data[0] : null
  if (error || !row || !Array.isArray(row.shared_names) || !Number.isSafeInteger(row.going_count)) return null
  const names = row.shared_names.map((name: unknown) => (typeof name === 'string' ? name : ''))
  return selectAttendeeNames(names, row.going_count)
}
