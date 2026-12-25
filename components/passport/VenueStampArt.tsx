'use client'

// One Passport stamp away from the booklet (FT-0377): the same drawing, ink, wear and turn (stamp-art.ts), on a small piece of the
// same paper. Loaded only where there is a stamp to draw.

import { useEffect, useRef } from 'react'
import { Pictures } from '@/components/passport/pictures'
import { plannedOutline, STAMP_BOX } from '@/components/passport/stamp-art'
import { stampSans, stampSlab } from '@/components/passport/stamp-fonts'
import type { BookStamp } from '@/lib/passport-book'
import type { VenueStamp } from '@/lib/passport-venues'

const FONTS = { sans: stampSans.style.fontFamily, slab: stampSlab.style.fontFamily }
/** The stamp is drawn with the fonts there are after this long, like the booklet's. */
const FONT_WAIT = 1500

const lettering = () => Promise.race([
  Promise.allSettled([FONTS.sans, FONTS.slab].map((family) => document.fonts.load(`700 20px ${family}`, 'AŁ'))),
  new Promise((resolve) => setTimeout(resolve, FONT_WAIT)),
])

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
    const art: BookStamp = { ...rest, city: '', place: '', page: 0, shows: [{ id: '', slug: null, day, printed: day, title: '' }] }
    const letters = lettering()
    const pictures = new Pictures(FONTS, letters, () => {})
    let gone = false
    void letters.then(async () => {
      if (gone) return
      if (art.planned) { node.replaceChildren(plannedOutline(art, FONTS)); return }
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
