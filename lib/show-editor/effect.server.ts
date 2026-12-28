import 'server-only'
import type { SupabaseClient } from '@supabase/supabase-js'
import { workOutImport, type ImportEffect } from '@/lib/data-transfer/effects.server'
import { isPastEither, readPresent, type DatabaseChange } from '@/lib/data-transfer/save.server'
import { needsSameActAnswer, type LineupEntry } from '@/lib/entities'
import type { ShowFields } from '@/lib/show-entities'

/*
 * What an artist added to a past show in Edit Show means for members (V2.3.1), counted exactly as for a file: everybody who was Going saw the
 * artist, unless they chose their artists of that show themselves. For administrators: the route checks that first. Nothing is written here.
 */

/** Null when no artist is added, the show is ahead, nobody was Going, or the lineup is not the one that was opened (saving then refuses it). */
export async function editEffect(db: SupabaseClient, id: string, fields: ShowFields, lineup: readonly LineupEntry[], revision: number | null, now: Date): Promise<ImportEffect | null> {
  const present = await readPresent(db, {
    shows: [id], venues: fields.venue_id ? [fields.venue_id] : [], artists: [...new Set(lineup.flatMap(({ artist_id }) => artist_id ?? []))],
  })
  const show = present.shows.get(id)
  if (!show || show.revision !== revision) return null
  const stored = new Map(show.entries.map((entry) => [entry.id, entry]))
  const entries = lineup.map((entry) => {
    const old = entry.entry_id ? stored.get(entry.entry_id) : undefined
    // "A different act" in the place of another one is a new entry, as public.set_show_lineup writes it.
    const kept = old && (entry.same_act || !needsSameActAnswer({ artist: old.billed_name, artist_id: old.artist_id }, { artist: entry.name, artist_id: entry.artist_id }))
    return {
      entry_id: kept ? old.id : undefined, name: entry.name, position: entry.position, artist_id: entry.artist_id ?? null,
      set_tag: entry.set_tag === undefined ? old?.set_tag ?? null : entry.set_tag, b2b_group: entry.b2b_group === undefined ? old?.b2b_group ?? null : entry.b2b_group,
    }
  })
  if (entries.every(({ entry_id }) => entry_id)) return null
  // Only what really changes: an unchanged start or place is no correction of its own.
  const set: DatabaseChange['set'] = {}
  if (fields.date_time && Date.parse(fields.date_time) !== Date.parse(show.date_time)) Object.assign(set, { date_time: fields.date_time, time_local: fields.time_local ?? show.time_local })
  const place = { venue_id: fields.venue_id === undefined ? show.venue_id : fields.venue_id, venue: fields.venue ?? show.venue, city: fields.city ?? show.city }
  if (place.venue_id !== show.venue_id || place.venue !== show.venue || place.city !== show.city) Object.assign(set, place)
  if (fields.series_id !== undefined && fields.series_id !== show.series_id) set.series_id = fields.series_id
  if (!isPastEither(show, set, now)) return null
  const worked = await workOutImport('shows', [{ id, expected: {}, set, lineup: entries }], present, now)
  return worked && worked.effect.members > 0 ? worked.effect : null
}
