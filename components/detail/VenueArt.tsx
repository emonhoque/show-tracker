'use client'

import { useState } from 'react'
import dynamic from 'next/dynamic'
import Link from '@/components/PressLink'
import { useAvailable } from '@/components/features/FeatureVisibility'
import { EntityArt } from '@/components/detail/EntityHeader'
import { longDate } from '@/lib/passport-book'
import type { VenueStamp } from '@/lib/passport-venues'
import './entity-page.css'

const VenueStampArt = dynamic(() => import('@/components/passport/VenueStampArt').then((module) => module.VenueStampArt), { ssr: false })

/**
 * A venue's picture (FT-0377): its own image when it has one, with the viewer's Passport stamp on the corner; otherwise the stamp
 * itself, or the monogram without either. The stamp leads to the Passport. An outline is a plan, never a visit.
 */
export function VenueArt({ image, name, stamp }: { image: string | null; name: string; stamp?: VenueStamp | null }) {
  const [failed, setFailed] = useState('')
  const passport = useAvailable('passport')
  const drawn = passport && stamp && failed !== stamp.key ? stamp : null
  return (
    <div className="venue-art" data-corner={image && drawn ? '' : undefined}>
      {(image || !drawn) && <EntityArt src={image} name={name} shape="square" />}
      {drawn && (
        <Link href="/profile/passport" prefetch={false} className="venue-stamp" data-planned={drawn.planned ? '' : undefined}
          aria-label={drawn.planned
            ? `No Passport stamp yet: your first visit is planned for ${longDate(drawn.day)}. Open your Passport`
            : `Your Passport stamp, first visit ${longDate(drawn.day)}. Open your Passport`}>
          <VenueStampArt stamp={drawn} onFailed={() => setFailed(drawn.key)} />
        </Link>
      )}
    </div>
  )
}
