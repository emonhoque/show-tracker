'use client'

import { useEffect } from 'react'
import { pageTitle } from '@/lib/page-title'

/**
 * Names the browser tab after the record a detail page shows, "Sample Night - Show Tracker" (DEC-395). The page passes
 * the name from the read it already makes, and `page`, the generic name its metadata title keeps ("Show"). That title
 * stays generic because Next.js resolves a page's metadata for every link to it that it prefetches: a name there would
 * cost a database read for each link on screen, and link previews must stay generic anyway.
 *
 * Next.js can put the generic title up after this runs (streamed metadata on a full page load, or a head that arrives
 * after the page), so the tab is taken back whenever it shows this page's generic title. Any other title is the next
 * page's own and is left alone. When the page is left, its generic title comes back unless another title is already up.
 * Nothing is written while the head has no title element: document.title would create one outside React's control.
 */
export function DocumentTitle({ page, name }: { page: string; name: string }) {
  useEffect(() => {
    const title = pageTitle(name)
    const generic = pageTitle(page)
    if (document.head.querySelector('title')) document.title = title
    const observer = new MutationObserver(() => {
      if (document.title === generic) document.title = title
    })
    observer.observe(document.head, { subtree: true, childList: true, characterData: true })
    return () => {
      observer.disconnect()
      if (document.title === title) document.title = generic
    }
  }, [page, name])
  return null
}
