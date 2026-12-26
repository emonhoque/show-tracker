import 'server-only'
import { readOwn, type ReadSection } from '@/lib/personal-export/own.server'

export const readArtistsSection: ReadSection = async (own) => {
  const [followed, attended] = await Promise.all([
    readOwn<{ id: string; artist_id: string; added_at: string | null; artist: { artist_name: string } | null }>(own, 'user_artists', 'id, artist_id, added_at, artist:artists(artist_name)', ['id']),
    own.attended,
  ])
  const seen = new Map<string, { artist_id: string | null; artist: string; shows: number; first: string; last: string }>()
  for (const fact of [...attended].sort((a, b) => a.day.localeCompare(b.day))) {
    for (const { key, name, artistId } of fact.people ?? []) {
      const known = seen.get(key)
      if (known) { known.shows += 1; known.last = fact.day } else seen.set(key, { artist_id: artistId, artist: name, shows: 1, first: fact.day, last: fact.day })
    }
  }
  return {
    title: 'Artists',
    tables: [
      {
        key: 'artists_seen', title: 'Artists you have seen', columns: [{ key: 'artist_id', label: 'Artist id', id: true }, { key: 'artist', label: 'Artist' }, { key: 'shows', label: 'Shows' }, { key: 'first', label: 'First time' }, { key: 'last', label: 'Last time' }],
        rows: [...seen.values()].sort((a, b) => b.shows - a.shows || a.artist.localeCompare(b.artist)),
      },
      {
        key: 'artists_followed', title: 'Artists you follow', columns: [{ key: 'artist_id', label: 'Artist id', id: true }, { key: 'artist', label: 'Artist' }, { key: 'since', label: 'Since', kind: 'moment' }],
        rows: followed.map((row) => ({ artist_id: row.artist_id, artist: row.artist?.artist_name ?? null, since: row.added_at })).sort((a, b) => (a.artist ?? '').localeCompare(b.artist ?? '')),
      },
    ],
  }
}
