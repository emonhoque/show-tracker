'use client'

import { useState } from 'react'
import { Ellipsis } from 'lucide-react'
import { entityMonogram } from '@/lib/entities'
import type { MerchArtistGroup } from '@/lib/merch-shelves'
import { revealTabbed } from '@/lib/reveal-tabbed'
import './merch.css'

/** An artist's round picture; the initials where there is no picture or it does not load. Decorative: the name always stands beside it. */
export function MerchArtistFace({ name, image }: { name: string; image: string | null }) {
  const [failed, setFailed] = useState<string | null>(null)
  return (
    <span className="merch-face" aria-hidden="true">
      {image && failed !== image ? (
        // eslint-disable-next-line @next/next/no-img-element -- external artwork with a local fallback, as in IdentityThumb
        <img src={image} alt="" loading="lazy" referrerPolicy="no-referrer" draggable={false} onError={() => setFailed(image)} />
      ) : entityMonogram(name)}
    </span>
  )
}

/** So many artists are listed at once; the rest follow at a press, so that a wide screen keeps its photographs on the first screen. */
const LISTED = 23

/**
 * The artist selector (FT-0386): one round picture for each artist in the collection, in the order of the shelves, and All, which is
 * chosen at first. A row to swipe on a phone; from 1024px, where a mouse cannot swipe, it wraps.
 */
export function MerchArtists({ groups, total, selected, onSelect, undecided }: {
  groups: readonly MerchArtistGroup[]
  /** Items of all artists together. */
  total: number
  /** The chosen artist's key; null for All. */
  selected: string | null
  onSelect: (key: string | null) => void
  /** The order depends on a choice this device keeps, which the server does not know (lib/device-choices.ts). */
  undecided?: boolean
}) {
  const [all, setAll] = useState(false)
  const listed = all || groups.length <= LISTED + 1 ? groups : groups.filter((group, index) => index < LISTED || group.key === selected)
  const more = groups.length - listed.length
  return (
    <div role="group" aria-label="Artist" className="merch-artists" onKeyUp={revealTabbed} data-undecided={undecided ? 'merch' : undefined}>
      <button type="button" className="merch-artist" aria-pressed={selected === null} aria-label={`All, ${total} ${total === 1 ? 'item' : 'items'}`} onClick={() => onSelect(null)}>
        <span className="merch-face merch-face-all" aria-hidden="true">{total}</span>
        <span className="merch-artist-name">All</span>
      </button>
      {listed.map(({ key, name, image, items }) => (
        <button key={key} type="button" className="merch-artist" aria-pressed={selected === key} title={name}
          aria-label={`${name}, ${items.length} ${items.length === 1 ? 'item' : 'items'}`} onClick={() => onSelect(selected === key ? null : key)}>
          <MerchArtistFace name={name} image={image} />
          <span className="merch-artist-name">{name}</span>
          {items.length > 1 && <span className="merch-artist-count" aria-hidden="true">{items.length}</span>}
        </button>
      ))}
      {more > 0 && (
        <button type="button" className="merch-artist" aria-label={`Show ${more} more artists`} onClick={() => setAll(true)}>
          <span className="merch-face" aria-hidden="true"><Ellipsis /></span>
          <span className="merch-artist-name">{more} more</span>
        </button>
      )}
    </div>
  )
}
