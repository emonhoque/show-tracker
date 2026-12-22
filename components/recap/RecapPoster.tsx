'use client'

import { memo, useState } from 'react'
import Image from 'next/image'
import { GeneratedShowArt } from '@/components/artwork/GeneratedShowArt'
import type { PosterShow } from '@/lib/recap-stats'

/**
 * A show's poster filling its frame, or the show's generated artwork (FT-0211) when it has none or the picture fails. Small and
 * decorative: the show is always named beside it, or counted by the month it stands in. `sizes` is the frame's real width, so a
 * small poster never loads a large picture; posters off the screen wait until they come near.
 */
export const RecapPoster = memo(function RecapPoster({ show, sizes }: { show: PosterShow; sizes: string }) {
  const [failed, setFailed] = useState<string | null>(null)
  if (!show.poster || failed === show.poster) {
    return <GeneratedShowArt decorative id={show.id} title={show.title} venue={show.venue} city={show.city} />
  }
  return <Image src={show.poster} alt="" fill sizes={sizes} draggable={false} onError={() => setFailed(show.poster)} />
})
