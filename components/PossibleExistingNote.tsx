import Link from '@/components/PressLink'
import { artistPath } from '@/lib/entities'
import type { LookalikeArtist } from '@/lib/unlinked-lookalikes'

/**
 * MAINT-18 (B-91): an informational note shown where a Spotify artist can be tracked. An existing artist with a similar
 * name has no Spotify link, so tracking this profile would create a second artist. It never blocks and never merges.
 */
export function PossibleExistingNote({ artists }: { artists: readonly Pick<LookalikeArtist, 'id' | 'slug' | 'artist_name' | 'disambiguation' | 'tier'>[] | undefined }) {
  if (!artists?.length) return null
  const link = (artist: (typeof artists)[number]) => (
    <Link href={artistPath(artist)} className="underline">{artist.disambiguation ? `${artist.artist_name} (${artist.disambiguation})` : artist.artist_name}</Link>
  )
  const list = (items: typeof artists) => items.map((artist, index) => <span key={artist.id}>{index > 0 && ', '}{link(artist)}</span>)
  // A hint without a tier (an older response) is read as a same-name match, the stricter reading.
  const same = artists.filter((artist) => artist.tier !== 'close_name')
  const close = artists.filter((artist) => artist.tier === 'close_name')
  return (
    <span className="block text-xs text-muted-foreground" data-testid="possible-existing">
      {same.length > 0 && (
        <span className="block">
          Same name already in Show Tracker without a Spotify link: {list(same)}. You will be asked to confirm before a separate artist is added.
        </span>
      )}
      {close.length > 0 && <span className="block">Close name, no Spotify link: {list(close)}.</span>}
    </span>
  )
}
