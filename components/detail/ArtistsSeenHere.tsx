'use client'

import { useId, useState } from 'react'
import Link from '@/components/PressLink'
import { ActionButton } from '@/components/ui/button'
import { IdentityThumb } from '@/components/ui/identity-row'
import type { ArtistSeenHere } from '@/lib/artists-seen-here'
import { artistPath } from '@/lib/entities'
import { times } from '@/lib/entity-history'
import { useMediaQuery } from '@/lib/hooks/browser-state'
import { plural } from '@/components/detail/ShowHistory'
import './entity-page.css'

/** The artists the viewer saw at a venue (their own Artists Seen). Null when they could not be read. */
export function ArtistsSeenHere({ artists }: { artists: readonly ArtistSeenHere[] | null }) {
  const headingId = useId()
  const listId = useId()
  const wide = useMediaQuery('(min-width: 760px)')
  const [open, setOpen] = useState(false)
  if (artists && artists.length === 0) return null
  const preview = wide ? 12 : 6
  // One hidden name is not worth a button.
  const folds = (artists?.length ?? 0) > preview + 1
  const shown = open || !folds ? artists : artists?.slice(0, preview)
  return (
    <section className="detail-section" aria-labelledby={headingId}>
      <div className="detail-section-head">
        <h2 id={headingId}>Artists you’ve seen here</h2>
        {artists && <span className="detail-count">{plural(artists.length, 'artist')}</span>}
      </div>
      {!shown ? <p className="detail-quiet">The artists you’ve seen here could not be loaded right now.</p> : (
        <ul id={listId} className="entity-artists">
          {shown.map((artist) => {
            const content = (
              <>
                <IdentityThumb src={artist.image} kind="artist" size={44} />
                <span className="entity-artist-text"><b>{artist.name}</b>{artist.shows > 1 && <span>{times(artist.shows)}</span>}</span>
              </>
            )
            return (
              <li key={artist.key}>
                {artist.id
                  ? <Link href={artistPath({ id: artist.id, slug: artist.slug })} className="entity-artist" prefetch={false}>{content}</Link>
                  : <span className="entity-artist">{content}</span>}
              </li>
            )
          })}
        </ul>
      )}
      {folds && (
        <ActionButton type="button" className="detail-more" aria-expanded={open} aria-controls={listId} onClick={() => setOpen((current) => !current)}>
          {open ? 'Show fewer' : `Show all ${artists?.length}`}
        </ActionButton>
      )}
    </section>
  )
}
