import Link from 'next/link'
import { artistPath } from '@/lib/entities'
import type { LookalikeArtist } from '@/lib/unlinked-lookalikes'

/**
 * MAINT-18 (B-91): an informational note shown where a Spotify artist can be tracked. An existing artist with a similar
 * name has no Spotify link, so tracking this profile would create a second artist. It never blocks and never merges.
 */
export function PossibleExistingNote({ artists }: { artists: readonly Pick<LookalikeArtist, 'id' | 'slug' | 'artist_name' | 'disambiguation'>[] | undefined }) {
  if (!artists?.length) return null
  return (
    <span className="block text-xs text-muted-foreground" data-testid="possible-existing">
      Possible match already in Show Tracker without a Spotify link:{' '}
      {artists.map((artist, index) => (
        <span key={artist.id}>
          {index > 0 && ', '}
          <Link href={artistPath(artist)} className="underline">{artist.disambiguation ? `${artist.artist_name} (${artist.disambiguation})` : artist.artist_name}</Link>
        </span>
      ))}
      . Tracking this profile adds a separate artist.
    </span>
  )
}
