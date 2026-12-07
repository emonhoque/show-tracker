/** Artist attendance uses normalized lineup rows only; billing JSON is never a statistical fallback. */
export interface ArtistEntry {
  artist_id: string | null
  billed_name: string
  billing?: string | null
}

export interface AttendedArtist {
  key: string
  artistId: string | null
  name: string
  billing: string | null
}

/** Conservative text identity: preserve punctuation, accents and word order; never match an artist by name. */
export function normalizedArtistName(name: string): string {
  return name.normalize('NFC').trim().replace(/\s+/gu, ' ').toLowerCase()
}

export const BILLING_RANK: Readonly<Record<string, number>> = { Headliner: 3, Support: 2, Local: 1 }

/** Default attendance: every current lineup artist, once per show, at their highest billing. */
export function artistsAtShow(entries: readonly ArtistEntry[]): AttendedArtist[] {
  const artists = new Map<string, AttendedArtist>()
  for (const entry of entries) {
    const name = entry.billed_name.trim()
    const artistId = entry.artist_id
    const normalized = normalizedArtistName(name)
    if (!artistId && !normalized) continue
    const key = artistId ? `artist:${artistId}` : `name:${normalized}`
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
  const name = row.name?.trim()
  return name ? `legacy:${name}` : null
}
