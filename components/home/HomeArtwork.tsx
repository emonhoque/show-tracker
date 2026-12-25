'use client'

import { useState, type CSSProperties } from 'react'
import Image from 'next/image'
import { Music2 } from 'lucide-react'
import { GeneratedShowArt } from '@/components/artwork/GeneratedShowArt'

interface HomeArtworkProps {
  src: string | null
  /** `lead` is the lead show's poster; `row` stands beside a plan or a community show. Sizes live in home.css. */
  size: 'lead' | 'row'
  /** The show's id, title, venue and city: its generated artwork (FT-0211) replaces the placeholder when there is no poster. */
  art?: { id?: string | null; title: string; venue?: string | null; city?: string | null }
}

/**
 * Event artwork shown at its own proportions: the frame takes the image's natural
 * ratio (measured on load) and the picture is `contain`ed in it, so nothing is
 * cropped and nothing is stretched. Decorative: the show's name is always beside it.
 * Not ShowPoster, which is tied to the Shows card (date chips, full-size viewer, shows.css).
 */
export function HomeArtwork(props: HomeArtworkProps) {
  return <ArtworkFrame key={props.src} {...props} />
}

function ArtworkFrame({ src, size, art }: HomeArtworkProps) {
  const [ratio, setRatio] = useState(0.75)
  const [failed, setFailed] = useState(false)

  const measure = (image: HTMLImageElement | null) => {
    // An image that finished loading before hydration never fires React's onLoad.
    if (image?.complete && image.naturalWidth && image.naturalHeight) setRatio(image.naturalWidth / image.naturalHeight)
  }

  return (
    <div className="home-art" data-size={size} data-missing={!src || failed ? '' : undefined} style={{ '--art-ratio': ratio } as CSSProperties} aria-hidden="true">
      {src && !failed ? (
        <Image
          ref={measure}
          src={src}
          alt=""
          fill
          sizes={size === 'lead' ? '(min-width: 1240px) 300px, (min-width: 760px) 240px, 122px' : '(min-width: 1024px) 160px, 92px'}
          className="object-contain"
          loading={size === 'lead' ? 'eager' : undefined}
          onLoad={(event) => {
            const { naturalWidth, naturalHeight } = event.currentTarget
            if (naturalWidth && naturalHeight) setRatio(naturalWidth / naturalHeight)
          }}
          onError={() => setFailed(true)}
        />
      ) : art ? (
        <GeneratedShowArt decorative {...art} />
      ) : (
        <Music2 className="home-art-icon" strokeWidth={1.5} />
      )}
    </div>
  )
}
