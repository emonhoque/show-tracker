'use client'

import { IdentityThumb } from '@/components/ui/identity-row'
import type { Artwork } from '@/lib/companion/live'

/*
 * The picture of a set (Live Mode, FT-0320): the artist's own artwork (Spotify or an uploaded image), one picture for a solo
 * set and a short overlapping row for a back-to-back set. An act without artwork keeps its place with the application's own
 * artist fallback, so a joint set always shows one picture per act. Decorative: the name is always in the text beside it.
 */
export function ArtistArt({ artwork, size = 40, className }: { artwork: readonly Artwork[]; size?: number; className?: string }) {
  const shown = artwork.slice(0, 3)
  const extra = artwork.length - shown.length
  return (
    <span className={`companion-art${className ? ` ${className}` : ''}`} data-count={shown.length} aria-hidden="true"
      style={{ ['--art-size' as string]: `${size}px` }}>
      {shown.length === 0 && <IdentityThumb src={null} kind="artist" size={size} />}
      {shown.map((art, index) => (
        <span key={`${art.name}-${index}`} className="companion-art-item" style={{ zIndex: shown.length - index }}>
          <IdentityThumb src={art.url} kind="artist" size={size} />
        </span>
      ))}
      {extra > 0 && <span className="companion-art-more">+{extra}</span>}
    </span>
  )
}
