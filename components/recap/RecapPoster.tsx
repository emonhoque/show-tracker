'use client'

import { memo, useState } from 'react'
import Image from 'next/image'
import { GeneratedShowArt, SmallShowArt } from '@/components/artwork/GeneratedShowArt'
import type { PosterShow } from '@/lib/recap-stats'

/**
 * A show's poster filling its frame, or the show's generated artwork (FT-0211) when it has none or the picture fails. Small and
 * decorative: the show is always named beside it, or counted by the month it stands in. Posters off the screen wait until they
 * come near. The frame says how wide it is, so a small poster never loads a large picture: `size`, the most it ever measures, under
 * 84 px (one light element, for the hundreds of a chart), or `sizes` where it can be larger.
 */
export const RecapPoster = memo(function RecapPoster({ show, size, sizes }: { show: PosterShow } & ({ size: number; sizes?: undefined } | { size?: undefined; sizes: string })) {
  const [failed, setFailed] = useState<string | null>(null)
  if (!show.poster || failed === show.poster) {
    return size === undefined
      ? <GeneratedShowArt decorative id={show.id} title={show.title} venue={show.venue} city={show.city} />
      : <SmallShowArt id={show.id} title={show.title} />
  }
  const picture = { src: show.poster, alt: '', draggable: false, onError: () => setFailed(show.poster) }
  // Half as wide again, so its double is sharp on a phone's three pixels to one.
  return size === undefined ? <Image {...picture} alt="" fill sizes={sizes} /> : <Image {...picture} alt="" width={Math.ceil(size * 1.5)} height={Math.ceil(size * 2)} />
})
