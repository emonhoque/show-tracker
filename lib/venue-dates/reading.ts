// Reading the stored shows as they would be with other zones or start times (FT-0404, DEC-957). The dry run of the venue-date rule and the
// preview of a venue's correction both count twice with the same rules, once per reading, and compare. Nothing is written here.

export interface DateReading {
  /** Every date in New York, whatever the venue: the rule before 2.2.6. */
  eastern?: boolean
  /** Another time zone for a venue, by venue id. */
  zones?: ReadonlyMap<string, string | null>
  /** Another start, and the written time that goes with it, by show id. */
  starts?: ReadonlyMap<string, { start: string; time: string }>
}

type StoredShow = { id: string; date_time: string; venue_id: string | null; time_local?: string | null; place: { time_zone?: string | null } | null }

/** One stored show under a reading. Without one it is the row itself. */
export function readShow<T extends StoredShow>(row: T, reading?: DateReading): T {
  if (!reading) return row
  const moved = reading.starts?.get(row.id)
  const zone = reading.eastern ? null
    : row.venue_id && reading.zones?.has(row.venue_id) ? reading.zones.get(row.venue_id)! : row.place?.time_zone
  return {
    ...row,
    ...(moved ? { date_time: moved.start, ...(row.time_local !== undefined ? { time_local: moved.time } : {}) } : {}),
    place: row.place && { ...row.place, time_zone: zone ?? null },
  }
}
