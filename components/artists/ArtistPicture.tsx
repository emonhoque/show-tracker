'use client'

import { useState } from 'react'
import { NAME_LEADING, nameInitials, nameLines } from '@/lib/artwork/artist-name-art'
import { colorwayFor } from '@/lib/artwork/billing'
import './artist-picture.css'

/**
 * An artist's picture where the picture is the content (Goals, the bucket list): it fills the box it is put in, and an artist without one,
 * or whose picture fails, is drawn as their name on one of the show artwork's four colorways (their initials with `small`, where a name
 * could not be read). Decorative: the artist is always named beside it. A compact list row keeps IdentityThumb.
 */
export function ArtistPicture({ id, name, src, small = false, eager = false, className }: {
  /** The artist's id chooses the colorway; without one the name does. */
  id?: string | null
  name: string
  src?: string | null
  small?: boolean
  eager?: boolean
  className?: string
}) {
  const [failed, setFailed] = useState<string | null>(null)
  const shown = src && failed !== src ? src : null
  const way = colorwayFor(id || name)
  return (
    <span className={className ? `artist-picture ${className}` : 'artist-picture'} data-small={small ? '' : undefined} aria-hidden="true"
      style={shown ? undefined : { background: way.ground, color: way.hi }}>
      {shown
        // eslint-disable-next-line @next/next/no-img-element -- external or blob artwork with a local fallback, as in IdentityThumb
        ? <img src={shown} alt="" loading={eager ? 'eager' : 'lazy'} referrerPolicy="no-referrer" draggable={false} onError={() => setFailed(shown)} />
        : small ? <span className="artist-picture-initials">{nameInitials(name)}</span> : <NameArt name={name} />}
    </span>
  )
}

function NameArt({ name }: { name: string }) {
  const { size, lines } = nameLines(name)
  return (
    <svg viewBox="0 0 100 100" preserveAspectRatio="xMinYMax meet" focusable="false">
      {lines.map((line, index) => (
        <text key={index} x="8" y={92 - (lines.length - 1 - index) * size * NAME_LEADING} fontSize={size}>{line}</text>
      ))}
    </svg>
  )
}
