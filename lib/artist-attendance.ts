/** Artist attendance uses normalized lineup rows only; billing JSON is never a statistical fallback. */
export interface ArtistEntry {
  /** The lineup entry id (MIG-034), which a member's artist selection names. */
  id?: string
  artist_id: string | null
  billed_name: string
  billing?: string | null
  /** A specialty or alter-ego set label ("Detox"); the entry stays under its canonical artist (FT-0068). */
  set_tag?: string | null
  /** Entries of one show with the same non-null value are one back-to-back performance (FT-0066). */
  b2b_group?: number | null
}

export interface AttendedArtist {
  key: string
  artistId: string | null
  name: string
  billing: string | null
}

/** Same key as private.artist_name_key: NFC, JS whitespace, ASCII case only. Canonical IDs take precedence. */
export function normalizedArtistName(name: string): string {
  return name.normalize('NFC').trim().replace(/\s+/gu, ' ').replace(/[A-Z]/g, (char) => char.toLowerCase())
}

export const BILLING_RANK: Readonly<Record<string, number>> = { Headliner: 3, Support: 2, Local: 1 }

/** The identity an entry counts as: the artist, otherwise the normalized billed name; null for an entry that names nobody. */
export function artistKey(entry: Pick<ArtistEntry, 'artist_id' | 'billed_name'>): string | null {
  if (entry.artist_id) return `artist:${entry.artist_id}`
  const name = normalizedArtistName(entry.billed_name)
  return name ? `name:${name}` : null
}

/** The entry ids a member saw on each customized show. A show that is not listed is the default: every artist. */
export type Selections = ReadonlyMap<string, ReadonlySet<string>>
/** Selections of several members: show id, then member id. Only accounts customize, never unclaimed names. */
export type Overrides = ReadonlyMap<string, ReadonlyMap<string, ReadonlySet<string>>>

/**
 * The entries that count for one member at one show (MAINT-09). Without a selection that is the whole lineup, including
 * artists added later. With one (to which the database adds artists billed later, MIG-140), it is every entry of each artist that has a selected entry, so an artist billed twice
 * is seen once and keeps the show's highest billing. An entry that shares a back-to-back performance with a selected one
 * is seen too: nobody is at one artist's half of a joint set and misses the other's (FT-0066). An empty selection means the
 * member saw nobody. This is the ARTIST view; which sets were seen is `seenPerformances` (lib/performances.ts), which does
 * not spread a selection across an artist's other sets.
 */
export function entriesSeen<T extends ArtistEntry>(entries: readonly T[], selected?: ReadonlySet<string> | null): readonly T[] {
  if (!selected) return entries
  const groups = new Set(entries.flatMap((entry) => (entry.id && selected.has(entry.id) && entry.b2b_group != null ? [entry.b2b_group] : [])))
  const seen = new Set(entries.flatMap((entry) => (
    (entry.id && selected.has(entry.id)) || (entry.b2b_group != null && groups.has(entry.b2b_group)) ? [artistKey(entry)] : [])))
  return entries.filter((entry) => { const key = artistKey(entry); return key !== null && seen.has(key) })
}

type ChoiceEntry = ArtistEntry & { id: string }

/**
 * A member's own selection after the lineup changed, as the database keeps it (V2.3.1, MIG-140: private.carry_attendance_choices and
 * private.carry_attendance_to_duplicate). An added entry is selected too, unless the member left that artist out: the artist was there and none of
 * their entries was selected, or they had left the artist out when it was last taken off the lineup (`left_out`). One that joins a back-to-back set is selected with that set. For the preview only; the database writes it.
 */
export function selectionAfter(before: readonly ChoiceEntry[], after: readonly ChoiceEntry[], selected: ReadonlySet<string>, remembered: readonly string[] = []): ReadonlySet<string> {
  const stored = new Set(before.map(({ id }) => id)), stays = new Map(after.map((entry) => [entry.id, entry]))
  const was = before.map((entry) => stays.get(entry.id) ?? entry), kept = after.filter(({ id }) => stored.has(id)), added = after.filter(({ id }) => !stored.has(id))
  const name = (entry: ChoiceEntry) => normalizedArtistName(entry.billed_name)
  const leftOut = (entry: ChoiceEntry) => {
    const same = was.filter((old) => artistKey(old) === artistKey(entry) || (name(old) === name(entry) && (!old.artist_id || !entry.artist_id)))
    if (same.length) return !same.some(({ id }) => selected.has(id))
    return remembered.includes(artistKey(entry)!) || remembered.includes(`${entry.artist_id ? 'name' : 'billed'}:${name(entry)}`)
  }
  const given = added.filter((entry) => {
    if (leftOut(entry)) return false
    if (entry.b2b_group == null) return true
    const joined = kept.filter((old) => old.b2b_group === entry.b2b_group)
    return joined.length ? joined.some(({ id }) => selected.has(id)) : !added.some((other) => other.b2b_group === entry.b2b_group && leftOut(other))
  })
  const carried = before.filter(({ id }) => selected.has(id) && !stays.has(id)).flatMap((gone) => after.find((entry) => artistKey(entry) === artistKey(gone)) ?? [])
  return new Set([...[...selected].filter((id) => stays.has(id)), ...[...given, ...carried].map(({ id }) => id)])
}

/** The artists of the given entries, once per show, at their highest billing. Pass `entriesSeen` for one member. */
export function artistsAtShow(entries: readonly ArtistEntry[]): AttendedArtist[] {
  const artists = new Map<string, AttendedArtist>()
  for (const entry of entries) {
    const name = entry.billed_name.trim()
    const artistId = entry.artist_id
    const key = artistKey(entry)
    if (!key) continue
    const previous = artists.get(key)
    const billing = entry.billing ?? null
    if (!previous) artists.set(key, { key, artistId, name, billing })
    else if ((BILLING_RANK[billing ?? ''] ?? 0) > (BILLING_RANK[previous.billing ?? ''] ?? 0)) previous.billing = billing
  }
  return [...artists.values()]
}

/** Unique identities and repeat attendance credits are different metrics. Call with eligible shows only. */
export function artistAttendanceTotals(shows: ReadonlyArray<{ lineup: readonly ArtistEntry[] }>) {
  const identities = new Set<string>()
  let credits = 0
  for (const show of shows) {
    for (const artist of artistsAtShow(show.lineup)) {
      identities.add(artist.key)
      credits++
    }
  }
  return { uniqueArtists: identities.size, credits }
}

/** Accounts and unclaimed historical names remain separate; claiming is handled by the existing ownership transfer. */
export function attendeeKey(row: { user_id: string | null; name?: string | null }): string | null {
  if (row.user_id) return row.user_id
  return row.name?.trim() ? `legacy:${row.name}` : null
}
