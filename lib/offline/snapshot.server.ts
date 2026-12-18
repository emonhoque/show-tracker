import 'server-only'
import type { SupabaseClient } from '@supabase/supabase-js'
import { readFestivalCompanion, readShowCompanions, type FestivalCompanion } from '@/lib/companion/read.server'
import { pickFestivalCompanion, pickShowCompanion } from '@/lib/offline/allowlist'
import { offlineEnvironment } from '@/lib/offline/environment'
import { OFFLINE_LOOKBACK_HOURS, OFFLINE_SCHEMA, OFFLINE_WINDOW_DAYS, type OfflineSnapshot } from '@/lib/offline/snapshot'

/*
 * The offline copy, server side (FT-0275). Read with the member's own session client, so row-level security decides what is
 * visible exactly as on the pages; nothing uses the service role. The copy holds every show the member answered (Going,
 * Maybe or Not going: owner, 2026-12-18, so a member can still look a show up offline)
 * that start within OFFLINE_WINDOW_DAYS (or started within the last OFFLINE_LOOKBACK_HOURS), each with its Concert Day
 * information, and every festival one of them belongs to, whole (all days of the current edition).
 *
 * Every value passes the explicit allowlist (lib/offline/allowlist.ts) before it leaves the server.
 */

const ANSWERED = new Set(['going', 'maybe', 'not_going'])

type PlannedShow = { id: string; date_time: string; series_id: string | null; rsvps: Array<{ status: string }> }

/**
 * The member's offline copy. Throws when the member's own shows cannot be read (the caller keeps the previous copy); a
 * festival that cannot be read is left out and listed in `incomplete`, so the rest still arrives.
 */
export async function buildOfflineSnapshot(supabase: SupabaseClient, viewerId: string, now: Date = new Date()): Promise<OfflineSnapshot> {
  const from = new Date(now.getTime() - OFFLINE_LOOKBACK_HOURS * 3_600_000).toISOString()
  const to = new Date(now.getTime() + OFFLINE_WINDOW_DAYS * 86_400_000).toISOString()
  // One read: the member's own answers on shows in the window. The embedded rows are the member's only (the filter), so the
  // status is checked here rather than with a second embedded filter.
  const { data, error } = await supabase.from('shows').select('id, date_time, series_id, rsvps!inner(status)')
    .eq('rsvps.user_id', viewerId).gte('date_time', from).lte('date_time', to).order('date_time')
  if (error) throw new Error('Could not read the member\'s shows', { cause: error })
  const planned = ((data ?? []) as PlannedShow[]).filter((show) => show.rsvps.some((rsvp) => ANSWERED.has(rsvp.status)))

  const incomplete: OfflineSnapshot['incomplete'] = []
  const seriesIds = [...new Set(planned.map((show) => show.series_id).filter((id): id is string => !!id))]
  let festivalIds: string[] = []
  if (seriesIds.length) {
    const { data: groups, error: groupError } = await supabase.from('show_series').select('id, type').in('id', seriesIds)
    if (groupError) throw new Error('Could not read the festivals', { cause: groupError })
    festivalIds = ((groups ?? []) as Array<{ id: string; type: string | null }>).filter((group) => group.type === 'festival').map((group) => group.id)
  }

  const [shows, festivals] = await Promise.all([
    readShowCompanions(supabase, viewerId, planned.map((show) => show.id)),
    Promise.all(festivalIds.map(async (id) => {
      const result = await readFestivalCompanion(supabase, viewerId, id, now)
      if (result.status === 'ok') return result.data
      if (result.status === 'error') incomplete.push({ kind: 'festival', id })
      return null
    })),
  ])

  return {
    schema: OFFLINE_SCHEMA,
    environment: offlineEnvironment(),
    userId: viewerId,
    generatedAt: now.toISOString(),
    windowDays: OFFLINE_WINDOW_DAYS,
    shows: shows.map(pickShowCompanion),
    festivals: festivals.filter((entry): entry is FestivalCompanion => entry !== null).map(pickFestivalCompanion),
    incomplete,
  }
}
