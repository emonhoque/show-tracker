'use client'

import { useState, type CSSProperties } from 'react'
import Image from 'next/image'
import { Music2 } from 'lucide-react'
import { PosterViewer } from '@/components/PosterViewer'

interface PosterProps {
  src?: string | null
  title: string
}

export function ShowPoster(props: PosterProps) {
  return <PosterArtwork key={props.src} {...props} />
}

// The artwork only: the card states the date, time and countdown beside the title (FC-050), never over the poster.
function PosterArtwork({ src, title }: PosterProps) {
  const [ratio, setRatio] = useState(0.75)
  const [failed, setFailed] = useState(false)
  const [open, setOpen] = useState(false)
  const style = { '--show-poster-ratio': ratio } as CSSProperties

  if (!src || failed) {
    return (
      <div className="show-poster missing-poster" style={style} role="img" aria-label="No poster available">
        <Music2 aria-hidden="true" className="size-6" strokeWidth={1.5} />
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
      <PosterViewer open={open} onOpenChange={setOpen} src={src} title={title} />
    </>
  )
}
