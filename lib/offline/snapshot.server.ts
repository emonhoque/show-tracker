import 'server-only'
import { createHash } from 'node:crypto'
import type { SupabaseClient } from '@supabase/supabase-js'
import { readFestivalCompanion, readShowCompanions, type FestivalCompanion } from '@/lib/companion/read.server'
import { askMyFeatures } from '@/lib/feature-access.server'
import { pickFestivalCompanion, pickShowCompanion } from '@/lib/offline/allowlist'
import { offlineEnvironment } from '@/lib/offline/environment'
import { OFFLINE_LOOKBACK_HOURS, OFFLINE_SCHEMA, OFFLINE_WINDOW_DAYS, type OfflineSnapshot } from '@/lib/offline/snapshot'
import { LATEST_END_HOURS } from '@/lib/show-lifecycle'

/*
 * The offline copy, server side (FT-0275). Read with the member's own session client, so row-level security decides what is
 * visible exactly as on the pages; nothing uses the service role. The copy holds every show the member answered (Going,
 * Maybe or Not going: owner, 2026-12-18, so a member can still look a show up offline)
 * that start within OFFLINE_WINDOW_DAYS (or started within the last OFFLINE_LOOKBACK_HOURS), each with its Concert Day
 * information, and every festival one of them belongs to, whole (all days of the current edition).
 *
 * Every value passes the explicit allowlist (lib/offline/allowlist.ts) before it leaves the server.
 *
 * What the copy reads, public.offline_copy_version reads too: a new column or table here belongs there (tests/offline/offline-version.test.mjs says which).
 */

const ANSWERED = new Set(['going', 'maybe', 'not_going'])

type PlannedShow = { id: string; date_time: string; group: { id: string; type: string | null } | null; rsvps: Array<{ status: string }> }

const HOUR = 3_600_000
/** The shows a copy read at `now` is about: from the last night to OFFLINE_WINDOW_DAYS ahead. */
const windowAt = (now: Date) => ({
  from: new Date(now.getTime() - OFFLINE_LOOKBACK_HOURS * HOUR).toISOString(),
  to: new Date(now.getTime() + OFFLINE_WINDOW_DAYS * 24 * HOUR).toISOString(),
})

/**
 * What the member's copy is made of at `now`, as one short text, in one question to the database (public.offline_copy_version): two
 * equal answers mean an equal copy. It also names the member, the database, this build and the day, so nothing is carried from one to the
 * other and every copy is built again at least once a day. Null when it could not be asked: then only the copy itself can tell.
 * Ask before building: a change made meanwhile then belongs to the next check, and is never taken for one the copy already has.
 */
export async function readOfflineVersion(supabase: SupabaseClient, viewerId: string, now: Date): Promise<string | null> {
  const { from, to } = windowAt(now)
  const { data, error } = await supabase.rpc('offline_copy_version', {
    p_from: from, p_to: to, p_edition_after: new Date(now.getTime() - LATEST_END_HOURS * HOUR).toISOString(),
  })
  if (error || typeof data !== 'string') return null
  return createHash('sha256').update(JSON.stringify([data, viewerId, offlineEnvironment(), OFFLINE_SCHEMA, process.env.NEXT_PUBLIC_BUILD_TAG ?? '', from.slice(0, 10)]))
    .digest('base64url').slice(0, 32)
}

/**
 * The member's offline copy. Throws when the member's own shows cannot be read (the caller keeps the previous copy); a
 * festival that cannot be read is left out and listed in `incomplete`, so the rest still arrives.
 */
export async function buildOfflineSnapshot(supabase: SupabaseClient, viewerId: string, now: Date = new Date()): Promise<OfflineSnapshot> {
  const { from, to } = windowAt(now)
  // One read: the member's own answers on shows in the window. The embedded rows are the member's only (the filter), so the
  // status is checked here rather than with a second embedded filter.
  const { data, error } = await supabase.from('shows').select('id, date_time, rsvps!inner(status), group:show_series(id, type)')
    .eq('rsvps.user_id', viewerId).gte('date_time', from).lte('date_time', to).order('date_time')
  if (error) throw new Error('Could not read the member\'s shows', { cause: error })
  const planned = ((data ?? []) as unknown as PlannedShow[]).filter((show) => show.rsvps.some((rsvp) => ANSWERED.has(rsvp.status)))

  const incomplete: OfflineSnapshot['incomplete'] = []
  const festivalIds = [...new Set(planned.flatMap(({ group }) => (group?.type === 'festival' ? [group.id] : [])))]

  // The copy is Concert Day and Festival Mode without a signal: with them off it holds nothing of theirs, and it is whole again with the next copy.
  const on = await askMyFeatures(supabase)
  // Without an answer the device keeps the copy it has.
  if (!on) throw new Error('Could not ask what is on')
  const [shows, festivals] = await Promise.all([
    on.concert_day === 'off' ? [] : readShowCompanions(supabase, viewerId, planned.map((show) => show.id)),
    Promise.all((on.festival_mode === 'off' ? [] : festivalIds).map(async (id) => {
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
