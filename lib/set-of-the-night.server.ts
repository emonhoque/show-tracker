import 'server-only'
import type { SupabaseClient } from '@supabase/supabase-js'
import { z } from 'zod'
import { readAttendanceSheet, type AttendancePerformance } from '@/lib/attendance-selection'
import { LINEUP_MAX } from '@/lib/entities'
import { entryKey, REFUSALS, type SetOfTheNightBoard, type SetOfTheNightRefusal, type SetOfTheNightSet, type SetOfTheNightState } from '@/lib/set-of-the-night'
import { readAttendanceMembers } from '@/lib/statistics-read'

// Set of the Night (FT-0391) on the member's own session. The database decides eligibility for every write
// (public.save_set_of_the_night) and which picks anyone may see (public.show_sets_of_the_night); this module only shapes the answers.
// The sets come from the member's own attendance sheet (lib/attendance-selection.ts), so the page lists exactly the sets that Artists
// Seen lists, and "saw" means what it means there. The member is always the session: nothing in a request names another member.

export const chooseSchema = z.strictObject({
  /** The entries of one set, as the board listed them. */
  entryIds: z.array(z.string().uuid()).min(1).max(LINEUP_MAX),
})

interface PickRow { user_id: string; entry_ids: string[]; state: SetOfTheNightState; label: string; chosen_at: string }

const asSet = (performance: AttendancePerformance): SetOfTheNightSet => ({
  key: performance.key, entryIds: [...performance.entryIds].sort(), artists: performance.artists, tag: performance.tag, b2b: performance.b2b,
})

/** The show's Sets of the Night as one member sees them, or null when the show is not there for them (missing or recycled). */
export async function readSetOfTheNight(supabase: SupabaseClient, userId: string, showId: string, now: Date = new Date()): Promise<SetOfTheNightBoard | null> {
  const [sheet, picked] = await Promise.all([
    readAttendanceSheet(supabase, userId, showId, now),
    supabase.rpc('show_sets_of_the_night', { p_show_id: showId }),
  ])
  if (!sheet) return null
  if (picked.error) throw new Error('Could not load the Sets of the Night', { cause: picked.error })
  const rows = (picked.data ?? []) as PickRow[]

  const sets = sheet.performances.map(asSet)
  const byEntries = new Map(sets.map((set) => [entryKey(set.entryIds), set]))
  const own = rows.find((row) => row.user_id === userId) ?? null
  const listed = new Set(sets.flatMap((set) => set.entryIds))
  const shown = rows.filter((row) => row.state === 'current' && byEntries.has(entryKey(row.entry_ids)))
  const people = await readAttendanceMembers(supabase, shown)

  const grouped = new Map<string, PickRow[]>()
  for (const row of shown) {
    const key = entryKey(row.entry_ids)
    grouped.set(key, [...(grouped.get(key) ?? []), row])
  }
  const choices = sheet.eligible ? sheet.performances.filter((performance) => performance.selected).map(asSet) : []
  return {
    lineupRevision: sheet.lineupRevision,
    eligible: choices.length > 0,
    choices,
    mine: own && {
      entryIds: [...own.entry_ids].sort(),
      label: own.label,
      // The database says that nobody went to a show that is off; the member is told that, not that their answer changed.
      // Split, joined or partly gone is a change; with none of its entries left the set is gone.
      state: own.state === 'not_attended' && !sheet.goesAhead ? 'show_off'
        : own.state === 'lineup_changed' && !own.entry_ids.some((entry) => listed.has(entry)) ? 'removed' : own.state,
      set: byEntries.get(entryKey(own.entry_ids)) ?? null,
    },
    // Lineup order, never by how many chose a set: this is taste, not a ranking.
    picks: sets.flatMap((set) => {
      const members = grouped.get(entryKey(set.entryIds))
      if (!members) return []
      return [{
        set,
        members: members.map((row) => ({
          id: row.user_id,
          name: people.get(row.user_id)?.display_name ?? 'A member',
          username: people.get(row.user_id)?.username ?? null,
          avatarUrl: people.get(row.user_id)?.avatar_url ?? null,
          you: row.user_id === userId,
        })),
      }]
    }),
  }
}

export type ChoiceResult = { ok: true } | { ok: false; status: number; error: string; reason?: SetOfTheNightRefusal }

/** Chooses or changes the member's pick. A refused choice says why, in the member's words. */
export async function chooseSetOfTheNight(supabase: SupabaseClient, showId: string, entryIds: readonly string[]): Promise<ChoiceResult> {
  const { error } = await supabase.rpc('save_set_of_the_night', { p_show_id: showId, p_entry_ids: entryIds })
  if (!error) return { ok: true }
  return refusal(error)
}

/** Removes the member's own pick, whatever its state. Removing nothing is not an error. */
export async function clearSetOfTheNight(supabase: SupabaseClient, showId: string): Promise<ChoiceResult> {
  const { error } = await supabase.rpc('clear_set_of_the_night', { p_show_id: showId })
  if (!error) return { ok: true }
  return refusal(error)
}

function refusal(error: { code?: string }): ChoiceResult {
  if (error.code === 'PT409') return { ok: false, status: 409, error: REFUSALS.lineup, reason: 'lineup' }
  if (error.code === 'PT403') return { ok: false, status: 403, error: REFUSALS.not_seen, reason: 'not_seen' }
  if (error.code === '42501') return { ok: false, status: 403, error: REFUSALS.not_attended, reason: 'not_attended' }
  if (error.code === 'P0002') return { ok: false, status: 404, error: 'Show not found' }
  if (error.code === '22023') return { ok: false, status: 400, error: 'Choose one set.' }
  console.error('Set of the Night write failed:', error.code ?? 'unexpected')
  return { ok: false, status: 500, error: 'Could not save your Set of the Night' }
}
