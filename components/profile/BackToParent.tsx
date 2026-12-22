'use client'

import { useLayoutEffect } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { ArrowLeft } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { cameBackHere, useReturnOrigin } from '@/lib/navigation-history'

/**
 * The way from a section to the Profile page on phones. Opened from the Profile page, it is the browser's own Back, so the list
 * is where the member left it; opened from anywhere else (Home, a notification, a shared address), it opens the Profile page.
 */
export function BackToProfile() {
  const router = useRouter()
  const fromProfile = useReturnOrigin()?.split(/[?#]/)[0] === '/profile'
  // The router keeps the scroll position when the new page's top is within the window, which is behind the pinned header: a section
  // opened from a list scrolled a little would start with this bar covered. A return keeps its own position.
  useLayoutEffect(() => {
    if (window.scrollY > 0 && !cameBackHere() && !window.location.hash && !window.matchMedia('(min-width: 760px)').matches) window.scrollTo({ top: 0, behavior: 'instant' })
  }, [])
  return (
    <Button asChild variant="ghost" size="icon" className="profile-back" aria-label="Back to Profile">
      <Link href="/profile" onClick={fromProfile ? (event) => {
        if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return
        event.preventDefault()
        router.back()
      } : undefined}>
        <ArrowLeft aria-hidden="true" />
      </Link>
    </Button>
  )
}
