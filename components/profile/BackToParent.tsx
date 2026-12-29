'use client'

import Link from '@/components/PressLink'
import { useRouter } from 'next/navigation'
import { ArrowLeft } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useReturnOrigin } from '@/lib/navigation-history'

export type ParentPage = {
  href: string
  label: string
  /** The page adds history entries of its own (its tabs), so the entry before this one need not be the parent. */
  ownHistory?: boolean
  /** Off where the page is read only when it is opened, as every link inside Settings is. */
  prefetch?: false
}

/**
 * The way from a page to the one it belongs to, on phones: a Profile section to Profile, a Settings page to Settings or Administration.
 * Opened from that page, it is the browser's own Back, so the list is where the member left it; opened from anywhere else (Home, a
 * notification, a shared address), it opens that page.
 */
export function BackToParent({ href, label, ownHistory = false, prefetch, onSelect }: ParentPage & {
  /** The development UI Kit goes back without leaving the page. */
  onSelect?: () => void
}) {
  const router = useRouter()
  const fromParent = useReturnOrigin()?.split(/[?#]/)[0] === href.split(/[?#]/)[0] && !ownHistory
  return (
    <Button asChild variant="ghost" size="icon" className="profile-back" aria-label={`Back to ${label}`}>
      <Link href={href} prefetch={prefetch} data-nav-back="" onClick={(event) => {
        // Already prevented: the unsaved-changes question is open, and its answer decides (components/settings/navigation.ts).
        if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return
        if (!onSelect && !fromParent) return
        event.preventDefault()
        if (onSelect) onSelect()
        else router.back()
      }}>
        <ArrowLeft aria-hidden="true" />
      </Link>
    </Button>
  )
}
