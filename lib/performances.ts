import { artistKey, artistsAtShow, BILLING_RANK, entriesSeen, type ArtistEntry, type AttendedArtist } from '@/lib/artist-attendance'

/*
 * Performances (V2.1 Task 6: FT-0066 back-to-back sets, FT-0067 several sets by one artist, FT-0068 specialty sets).
 *
 * A lineup entry is one artist credit. A PERFORMANCE is one set on stage: an entry with no b2b_group is a performance of its
 * own, and the entries of a show that share a non-null b2b_group are one joint (back-to-back) performance. A set label
 * (set_tag, "Detox") tells a specialty set apart from the artist's other sets; the entry stays under its canonical artist.
 *
 * The figures, one definition for every surface (Home, My Shows, profiles, artist pages, Recap, exports):
 *
 *   shows attended     the show has started and the member's RSVP is Going (lib/attendance.ts). Unchanged. A show with
 *                      several performances is still ONE show, and so is each show of a festival.
 *   festival days      the calendar days (America/New_York) with an attended show of a Festival group. Each day counts once,
 *                      however many shows or sets it has, as on the group's own page (DEC-920).
 *   distinct artists   canonical identities (or conservatively normalized unresolved names) the member saw. Unchanged: both
 *                      artists of a B2B set count, a second set by the same artist does not add a second artist.
 *   sets seen          performances the member saw. A B2B set is ONE set. Two sets by one artist at a show are two.
 *   B2B sets           seen performances with two or more distinct artists.
 *   specialty sets     seen performances carrying a set label.
 *   repeat sets        for each artist at each show, the sets seen beyond its first (a main set and a Detox set: one).
 *   artist's sets      for one artist: the seen performances it is part of (a B2B set counts once for each artist in it).
 *
 * Which performances a member saw: without a stored selection (the default for all history) every performance; with one, each
 * performance containing a selected entry (selection is per entry, so an artist's second set is its own tick). Planned sets
 * (companion_set_picks) are plans, never attendance, and are not read here.
 */

export interface PerformanceEntry extends ArtistEntry {
  id?: string
  slot?: number
  set_tag?: string | null
  b2b_group?: number | null
}

export interface Performance {
  /** Stable for one lineup: the group key of a joint set, else the entry id. */
  id: string
  entryIds: string[]
  /** The distinct artists on stage, in lineup order, each at its highest billing within the performance. */
  artists: AttendedArtist[]
  tag: string | null
  /** Two or more distinct artists share the set. */
  b2b: boolean
  /** The highest billing among its entries. */
  billing: string | null
}

/** The performances of one show's lineup, in lineup order (the position of a joint set is that of its first entry). */
export function performancesOf(entries: readonly PerformanceEntry[]): Performance[] {
  const ordered = [...entries].sort((a, b) => (a.slot ?? 0) - (b.slot ?? 0))
  const buckets = new Map<string, PerformanceEntry[]>()
  ordered.forEach((entry, index) => {
    const key = entry.b2b_group != null ? `b2b:${entry.b2b_group}` : (entry.id ?? `slot:${index}`)
    buckets.set(key, [...(buckets.get(key) ?? []), entry])
  })
  return [...buckets].map(([id, members]) => {
    const artists = artistsAtShow(members)
    const billing = members.reduce<string | null>((best, entry) =>
      ((BILLING_RANK[entry.billing ?? ''] ?? 0) > (BILLING_RANK[best ?? ''] ?? 0) ? entry.billing ?? null : best), members[0]?.billing ?? null)
    return {
      id,
      entryIds: members.flatMap((entry) => (entry.id ? [entry.id] : [])),
      artists,
      tag: members.find((entry) => entry.set_tag)?.set_tag ?? null,
      b2b: artists.length >= 2,
      billing,
    }
  })
}

/** The performances a member saw at one show: all of them without a selection, else those containing a selected entry. */
export function seenPerformances(entries: readonly PerformanceEntry[], selected?: ReadonlySet<string> | null): Performance[] {
  const all = performancesOf(entries)
  if (!selected) return all
  return all.filter((performance) => performance.entryIds.some((id) => selected.has(id)))
}

export interface SetCounts {
  /** Performances seen. */
  sets: number
  b2bSets: number
  specialtySets: number
  /** Sets seen beyond the first by the same artist at the same show. */
  repeatSets: number
}

/** Counts the performances in the list (already the ones seen). Each performance is counted once. */
export function setCounts(performances: readonly Performance[]): SetCounts {
  const perArtist = new Map<string, number>()
  for (const performance of performances) {
    for (const artist of performance.artists) perArtist.set(artist.key, (perArtist.get(artist.key) ?? 0) + 1)
  }
  return {
    sets: performances.length,
    b2bSets: performances.filter((performance) => performance.b2b).length,
    specialtySets: performances.filter((performance) => performance.tag !== null).length,
    repeatSets: [...perArtist.values()].reduce((sum, count) => sum + Math.max(0, count - 1), 0),
  }
}

export interface CountableShow {
  id: string
  /** The calendar day (`showDay`) of a show that belongs to a Festival group (show_series.type = 'festival'); absent for any other. */
  festivalDay?: string | null
  lineup: readonly PerformanceEntry[]
  /** The entry ids the member saw; absent is the default, every entry. Never a planned set. */
  selected?: ReadonlySet<string> | null
}

export interface AttendanceCounts extends SetCounts {
  showsAttended: number
  festivalDays: number
  uniqueArtists: number
  /** One credit per distinct artist per show. */
  artistCredits: number
}

/**
 * The shared counting rules over a member's ATTENDED shows (eligibility, Going and started, is the caller's: lib/attendance.ts).
 * A show listed twice counts once. Shows without a lineup count as shows and for their festival day but add no sets or artists.
 */
export function attendanceCounts(shows: readonly CountableShow[]): AttendanceCounts {
  const unique = [...new Map(shows.map((show) => [show.id, show])).values()]
  const identities = new Set<string>()
  let credits = 0
  const performances: Performance[][] = []
  let repeatSets = 0
  for (const show of unique) {
    for (const artist of artistsAtShow(entriesSeen(show.lineup, show.selected))) {
      identities.add(artist.key)
      credits++
    }
    const seen = seenPerformances(show.lineup, show.selected)
    performances.push(seen)
    repeatSets += setCounts(seen).repeatSets
  }
  const flat = performances.flat()
  const counts = setCounts(flat)
  return {
    showsAttended: unique.length,
    festivalDays: new Set(unique.flatMap((show) => show.festivalDay ?? [])).size,
    uniqueArtists: identities.size,
    artistCredits: credits,
    sets: counts.sets,
    b2bSets: counts.b2bSets,
    specialtySets: counts.specialtySets,
    // Repeats are within a show: the same artist's sets at two different shows are two shows, not repeats.
    repeatSets,
  }
}

/**
 * Whether a member saw an artist at a show, from the artist's own entries there and the show's grouped entries (any artist; a
 * back-to-back partner's tick counts for the whole joint set). Without a selection, everyone saw everyone.
 */
export function sawArtistAtShow(own: readonly PerformanceEntry[], grouped: readonly PerformanceEntry[], selected?: ReadonlySet<string> | null): boolean {
  if (!selected) return true
  return own.some((entry) => (entry.id && selected.has(entry.id))
    || (entry.b2b_group != null && grouped.some((mate) => mate.b2b_group === entry.b2b_group && mate.id && selected.has(mate.id))))
}

/** The set figures a surface shows next to its show and artist counts. */
export type SetFigures = Pick<AttendanceCounts, 'sets' | 'b2bSets' | 'specialtySets' | 'repeatSets' | 'festivalDays'>

const count = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString('en-US')} ${n === 1 ? one : many}`

/**
 * One quiet line for the set figures, or null when there are no sets: "42 sets · 4 festival days". A back-to-back, specialty or
 * repeat set is still a set, so it is already in the count and is not listed again (those figures stay on the artist and set
 * pages). Festival days are a different measure: the dates attended, whose sets are part of the set count. Shows are never in it.
 */
export function setsSummary(figures: SetFigures | undefined): string | null {
  if (!figures || figures.sets <= 0) return null
  return [
    count(figures.sets, 'set'),
    figures.festivalDays > 0 ? count(figures.festivalDays, 'festival day') : '',
  ].filter(Boolean).join(' · ')
}

export interface ArtistSetCounts {
  /** Shows at which the artist was seen. */
  shows: number
  /** Sets the artist was part of; a joint set counts once for each artist in it. */
  sets: number
  b2bSets: number
  /** Specialty sets by label, most seen first. */
  tags: Array<{ tag: string; count: number }>
}

/** One artist's figures over a member's attended shows: how many shows, how many sets, how many back-to-back, which labels. */
export function artistSetCounts(shows: readonly CountableShow[], key: string): ArtistSetCounts {
  const unique = [...new Map(shows.map((show) => [show.id, show])).values()]
  let showCount = 0
  let sets = 0
  let b2bSets = 0
  const tags = new Map<string, number>()
  for (const show of unique) {
    const mine = seenPerformances(show.lineup, show.selected).filter((performance) => performance.artists.some((artist) => artist.key === key))
    if (mine.length === 0) continue
    showCount++
    sets += mine.length
    for (const performance of mine) {
      if (performance.b2b) b2bSets++
      if (performance.tag) tags.set(performance.tag, (tags.get(performance.tag) ?? 0) + 1)
    }
  }
  return { shows: showCount, sets, b2bSets, tags: [...tags].map(([tag, count]) => ({ tag, count })).sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag)) }
}

/** A show's key for one artist entry, re-exported so surfaces use the same identity as the counts. */
export { artistKey }
