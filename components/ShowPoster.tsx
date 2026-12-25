'use client'

import { useState, type CSSProperties } from 'react'
import Image from 'next/image'
import { GeneratedShowArt } from '@/components/artwork/GeneratedShowArt'
import { PosterViewer } from '@/components/PosterViewer'
import { useOnceOpen } from '@/lib/hooks/use-once-open'

interface PosterProps {
  src?: string | null
  title: string
  /** The show's id, venue and city: what the generated artwork (shown when there is no poster, FT-0211) is drawn from. */
  id?: string | null
  venue?: string | null
  city?: string | null
}

export function ShowPoster(props: PosterProps) {
  return <PosterArtwork key={props.src} {...props} />
}

// The artwork only: the card states the date, time and countdown beside the title (FC-050), never over the poster.
function PosterArtwork({ src, title, id, venue, city }: PosterProps) {
  const [ratio, setRatio] = useState(0.75)
  const [failed, setFailed] = useState(false)
  const [open, setOpen] = useState(false)
  const viewerMounted = useOnceOpen(open)
  const style = { '--show-poster-ratio': ratio } as CSSProperties

  if (!src || failed) {
    return (
      // Generated artwork, never mistaken for a poster: its own frame and caption, and it says so (FT-0211).
      <div className="show-poster missing-poster" style={style} data-generated="">
        <GeneratedShowArt id={id} title={title} venue={venue} city={city} />
      </div>
    )
  }

  return (
    <>
      <button type="button" className="show-poster" style={style} aria-label={'View full-size poster for ' + title} aria-haspopup="dialog" onClick={() => setOpen(true)}>
          <Image
            src={src}
            alt=""
            fill
            sizes="(max-width: 759px) 118px, 180px"
            className="object-contain"
            onLoad={(event) => {
              const { naturalWidth, naturalHeight } = event.currentTarget
              if (naturalWidth && naturalHeight) setRatio(naturalWidth / naturalHeight)
            }}
            onError={() => setFailed(true)}
          />
      </button>
      {viewerMounted && <PosterViewer open={open} onOpenChange={setOpen} src={src} title={title} />}
    </>
  )
}
