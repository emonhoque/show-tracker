'use client'

// One Passport stamp away from the booklet (FT-0377): the same drawing, ink, wear and turn (stamp-art.ts), on a small piece of the
// same paper. Loaded only where there is a stamp to draw.

import { useEffect, useRef } from 'react'
import { Pictures } from '@/components/passport/pictures'
import { plannedOutline, STAMP_BOX } from '@/components/passport/stamp-art'
import { loadStampArt } from '@/components/passport/stamp-designs'
import { STAMP_FONTS, stampLettering } from '@/components/passport/stamp-fonts'
import type { BookStamp } from '@/lib/passport-book'
import type { VenueStamp } from '@/lib/passport-venues'

export function VenueStampArt({ stamp, onFailed }: { stamp: VenueStamp; onFailed: () => void }) {
  const host = useRef<HTMLSpanElement>(null)
  const failed = useRef(onFailed)
  useEffect(() => { failed.current = onFailed })
  // The page reads itself again after an answer changes: the same stamp is not drawn twice.
  const drawn = JSON.stringify(stamp)

  useEffect(() => {
    const node = host.current
    if (!node) return
    const { day, ...rest } = JSON.parse(drawn) as VenueStamp
    const art: BookStamp = { ...rest, place: '', page: 0, shows: [{ id: '', slug: null, day, printed: day, title: '' }] }
    const letters = Promise.all([stampLettering(), loadStampArt([art.spec.design])])
    const pictures = new Pictures(STAMP_FONTS, letters, () => {})
    let gone = false
    void letters.then(async () => {
      if (gone) return
      if (art.planned) { node.replaceChildren(plannedOutline(art, STAMP_FONTS)); return }
      pictures.setScale(node.clientWidth / STAMP_BOX)
      await pictures.ready(art)
      const url = pictures.stamp(art)
      if (gone) return
      if (!url) { failed.current(); return }
      const image = document.createElement('img')
      image.alt = ''
      image.draggable = false
      image.src = url
      node.replaceChildren(image)
    }).catch((error) => { console.error('Error drawing the stamp:', error); if (!gone) failed.current() })
    return () => { gone = true; pictures.destroy(); node.replaceChildren() }
  }, [drawn])

  return <span ref={host} className="venue-stamp-art" style={{ rotate: `${stamp.spec.rotation.toFixed(2)}deg` }} aria-hidden="true" />
}
