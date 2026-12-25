'use client'

import { useState, type CSSProperties } from 'react'
import Image from 'next/image'
import { GeneratedShowArt } from '@/components/artwork/GeneratedShowArt'
import './profile-poster.css'

/** What a poster is drawn from. */
export interface PosterShow { id: string; title: string; venue: string; city: string; poster_url?: string | null }

/** A poster this close to the 3:4 frame fills it without a visible edge. */
const FITS = 0.02

/**
 * A show's poster in a 3:4 frame, whole: a poster of another shape is never cropped, and the space beside it is filled with the same
 * picture, blurred (the browser already has it, so nothing more is loaded). Without a poster, the show's generated artwork (FT-0211).
 * Decorative: the show is always named by the link around it. Off-screen posters load as they come near.
 */
export function ProfilePoster(props: { show: PosterShow; sizes: string; /** Near the top of the page, so it is not left for later. */ eager?: boolean }) {
  return <Framed key={props.show.poster_url} {...props} />
}

function Framed({ show, sizes, eager }: Parameters<typeof ProfilePoster>[0]) {
  const [failed, setFailed] = useState(false)
  const [around, setAround] = useState<string | null>(null)
  if (!show.poster_url || failed) {
    return <span className="member-poster"><GeneratedShowArt decorative id={show.id} title={show.title} venue={show.venue} city={show.city} /></span>
  }
  return (
    <span className="member-poster" aria-hidden="true" data-around={around ? '' : undefined} style={around ? { '--poster': `url("${around}")` } as CSSProperties : undefined}>
      <Image
        src={show.poster_url} alt="" fill sizes={sizes} loading={eager ? 'eager' : 'lazy'} draggable={false} className="object-contain"
        onLoad={({ currentTarget: image }) => {
          const ratio = image.naturalWidth / image.naturalHeight
          if (ratio && Math.abs(ratio / 0.75 - 1) > FITS) setAround(image.currentSrc || image.src)
        }}
        onError={() => setFailed(true)}
      />
    </span>
  )
}
