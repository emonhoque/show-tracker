'use client'

import type { ComponentProps, PointerEvent } from 'react'
import NextLink from 'next/link'
import { useRouter } from 'next/navigation'
import { isKeptPage } from '@/lib/pages-kept'

/** A finger that rests this long is not scrolling; the browser itself tells of a scroll (`pointercancel`) sooner than that. */
const RESTING_MS = 50

/**
 * The link of this application, in place of `next/link`, so every page's links follow one rule (tests/ui/link-prefetch.test.mjs).
 *
 * Next.js asks the server for something about every link that comes into view. No page here has a part it could send ahead (all of them are the
 * member's own, and none has a loading screen), so those requests brought nothing a member ever saw: 8 to 24 for each page opened, each a
 * run of the proxy and of the page's function, and the larger part of all page requests on Vercel. A link asks for nothing now until it is
 * pressed: then the page it leads to is on its way while the finger is still down, if it is one that may be kept. A link with its own
 * `onPointerDown` decides for itself (the tabs, lib/tabs-ahead.ts).
 */
export default function PressLink({ prefetch = false, onPointerDown, ...props }: ComponentProps<typeof NextLink>) {
  const router = useRouter()
  const press = (event: PointerEvent<HTMLAnchorElement>) => {
    const { href, target } = props
    if (typeof href !== 'string' || prefetch !== false || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey
      || (target && target !== '_self') || !isKeptPage(href)) return
    const ask = () => router.prefetch(href, { kind: 'full' })
    if (event.pointerType === 'mouse') { ask(); return }
    const timer = window.setTimeout(ask, RESTING_MS)
    const stop = () => {
      window.clearTimeout(timer)
      window.removeEventListener('pointerup', stop)
      window.removeEventListener('pointercancel', stop)
    }
    window.addEventListener('pointerup', stop)
    window.addEventListener('pointercancel', stop)
  }
  return <NextLink {...props} prefetch={prefetch} onPointerDown={onPointerDown ?? press} />
}
