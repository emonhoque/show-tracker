import { artistsAtShow, type ArtistEntry } from '@/lib/artist-attendance'

/** An artist two members have both seen. Whose count is higher is deliberately not part of it: a profile never compares members. */
export interface ArtistInCommon {
  name: string
  /** Null for a billed name without an artist page. */
  artistId: string | null
}

type SeenShow = { lineup: readonly ArtistEntry[] }

/** How many shows each artist was seen at, by the shared identity rules. */
function artistsSeen(shows: readonly SeenShow[]) {
  const seen = new Map<string, ArtistInCommon & { shows: number }>()
  for (const show of shows) {
    for (const { key, name, artistId } of artistsAtShow(show.lineup)) {
      const known = seen.get(key)
      if (known) known.shows++
      else seen.set(key, { name, artistId, shows: 1 })
    }
  }
  return seen
}

/**
 * The artists both members have seen, at the same show or not, given the lineup entries each of them actually saw. The ones that matter
 * most to both come first: seen most often by the member who saw them less, then most often in all, then by name.
 */
export function artistsInCommon(theirs: readonly SeenShow[], mine: readonly SeenShow[]): ArtistInCommon[] {
  const ours = artistsSeen(mine)
  return [...artistsSeen(theirs)]
    .flatMap(([key, artist]) => {
      const own = ours.get(key)
      return own ? [{ name: artist.name, artistId: artist.artistId, least: Math.min(artist.shows, own.shows), all: artist.shows + own.shows }] : []
    })
    .sort((a, b) => b.least - a.least || b.all - a.all || a.name.localeCompare(b.name))
    .map(({ name, artistId }) => ({ name, artistId }))
}
