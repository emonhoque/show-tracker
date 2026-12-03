'use client'

import { useState, type CSSProperties } from 'react'
import Image from 'next/image'
import { Music2, X } from 'lucide-react'
import { Dialog, DialogClose, DialogContent, DialogTitle, DialogTrigger } from '@/components/ui/dialog'

interface PosterProps {
  src?: string | null
  title: string
  dateLabel: string
  countdown: string | null
}

export function ShowPoster(props: PosterProps) {
  return <PosterArtwork key={props.src} {...props} />
}

function PosterArtwork({ src, title, dateLabel, countdown }: PosterProps) {
  const [ratio, setRatio] = useState(0.75)
  const [failed, setFailed] = useState(false)
  const style = { '--show-poster-ratio': ratio } as CSSProperties
  const badges = ratio >= 0.6 && ratio <= 1.45 ? (
    <span className="show-poster-badges" aria-hidden="true">
      <span>{dateLabel}</span>
      {countdown && <span>{countdown}</span>}
    </span>
  ) : null

  if (!src || failed) {
    return (
      <div className="show-poster missing-poster" style={style} role="img" aria-label="No poster available">
        <Music2 aria-hidden="true" className="size-6" strokeWidth={1.5} />
        {badges}
      </div>
    )
  }

  return (
    <Dialog>
      <DialogTrigger asChild>
        <button type="button" className="show-poster" style={style} aria-label={'View full-size poster for ' + title}>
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
          {badges}
        </button>
      </DialogTrigger>
      <DialogContent className="show-poster-dialog" style={style} showCloseButton={false} aria-describedby={undefined}>
        <DialogTitle className="sr-only">{title} poster</DialogTitle>
        <div className="show-poster-full">
          <Image src={src} alt={title + ' poster'} fill sizes="(max-width: 620px) 90vw, 560px" className="object-contain" />
        </div>
        <DialogClose className="show-poster-close" aria-label="Close full-size poster">
          <X aria-hidden="true" className="size-4" />
        </DialogClose>
      </DialogContent>
    </Dialog>
  )
}
