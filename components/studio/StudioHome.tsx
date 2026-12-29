'use client'

import { usePathname, useRouter, useSearchParams } from 'next/navigation'
import { StudioFront } from '@/components/studio/StudioFront'
import { placeHref, SHOWN, type Shown } from '@/components/studio/StudioHost'

const HOME = placeHref({ at: 'studio' })

/** The front page of Studio at its addresses. What is shown is part of the address, so Back, a reload and a bookmark find it again. */
export function StudioHome({ first = 'all' }: { /** What the address shows that says nothing else. */ first?: Shown }) {
  const router = useRouter(), pathname = usePathname(), asked = useSearchParams().get('show')
  const show = (shown: Shown) => {
    const href = placeHref({ at: 'studio', shown })
    if (pathname === HOME) window.history.replaceState(null, '', href)
    else router.replace(href)
  }
  return <StudioFront shown={SHOWN.find((one) => one === asked) ?? first} onShow={show} />
}
