'use client'

import { useState } from 'react'
import Image from 'next/image'
import { Layers } from 'lucide-react'

/** Series artwork (own, or the fallback poster chosen by seriesArtwork), with a neutral placeholder when there is none or it fails to load. */
export function SeriesArtwork({ src, className = 'series-card-art' }: { src: string | null; className?: string }) {
  return <Artwork key={src ?? ''} src={src} className={className} />
}

function Artwork({ src, className }: { src: string | null; className: string }) {
  const [failed, setFailed] = useState(false)
  if (!src || failed) {
    return <div className={className} aria-hidden="true"><Layers className="size-5" strokeWidth={1.5} /></div>
  }
  return (
    <div className={className} style={{ position: 'relative', overflow: 'hidden' }}>
      <Image src={src} alt="" fill sizes="(max-width: 759px) 56px, 72px" className="object-cover" onError={() => setFailed(true)} />
    </div>
  )
}
