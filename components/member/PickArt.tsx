'use client'

import { useState } from 'react'
import Image from 'next/image'
import { Music, Ticket } from 'lucide-react'
import { ProfilePoster } from '@/components/member/ProfilePoster'
import type { HallCategory, HallEntry, HallHidden } from '@/lib/hall-of-fame'

/** Sets and artists are round, songs and albums square, concerts and festivals posters. The styles read it from `data-round`. */
export const shapeOf = (category: HallCategory) => (category === 'sets' || category === 'artists' ? 'round' : category === 'songs' || category === 'albums' ? 'square' : 'poster')

/** More artists than this in one set are named, not drawn. */
const FACES = 4

/**
 * The picture of a favorite (FT-0389). Decorative: its name always stands beside it. Without a picture, a sign in the same shape; a large poster draws the
 * show's generated artwork instead, which `small` has no room for. A set several artists played together shows each of them, as Set of the Night does.
 */
export function PickArt({ entry, sizes, small = false }: { entry: HallEntry | HallHidden; sizes: string; small?: boolean }) {
  if (entry.kind === 'hidden') return <Sign ticket={false} />
  if (entry.kind === 'concert' || entry.kind === 'festival') {
    const show = entry.kind === 'concert' ? entry.show
      : { id: entry.pick.show, title: entry.series.name, venue: '', city: '', poster_url: entry.series.artwork_url ?? entry.poster_url }
    return small && !show.poster_url ? <Sign ticket /> : <ProfilePoster show={show} sizes={sizes} />
  }
  const faces = entry.kind === 'set' ? entry.faces ?? [] : []
  if (faces.length > 1 && faces.some(Boolean)) {
    return (
      <span className="tp-faces" data-n={Math.min(faces.length, FACES)} aria-hidden="true">
        {faces.slice(0, FACES).map((src, index) => <span key={index}>{src ? <Cover key={src} src={src} sizes={sizes} /> : <Sign ticket={false} />}</span>)}
      </span>
    )
  }
  const src = entry.kind === 'set' ? faces[0] ?? entry.show.poster_url : entry.image
  return src ? <Cover key={src} src={src} sizes={sizes} /> : <Sign ticket={false} />
}

function Cover({ src, sizes }: { src: string; sizes: string }) {
  const [failed, setFailed] = useState(false)
  if (failed) return <Sign ticket={false} />
  return <span className="member-poster" aria-hidden="true"><Image src={src} alt="" fill sizes={sizes} draggable={false} className="object-cover" onError={() => setFailed(true)} /></span>
}

const Sign = ({ ticket }: { ticket: boolean }) => <span className="member-poster tp-sign" aria-hidden="true">{ticket ? <Ticket /> : <Music />}</span>
