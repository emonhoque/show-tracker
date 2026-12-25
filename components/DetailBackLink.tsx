'use client'

import Link from '@/components/PressLink'
import { useRouter } from 'next/navigation'
import { ArrowLeft } from 'lucide-react'
import { ActionButton } from '@/components/ui/button'
import { originLabel, useReturnOrigin } from '@/lib/navigation-history'

/**
 * Shared detail-page return control (MAINT-13A). When the page was opened from another page of the app, it returns
 * there with the browser's own Back, so the originating list keeps its place, and it names that page (FC-048, QA-011).
 * Opened from outside the app (a shared link, a new tab), it goes to the route's default destination.
 */
export function DetailBackLink({ href = '/shows', label = 'Shows' }: { href?: string; label?: string }) {
  const router = useRouter()
  const origin = useReturnOrigin()
  return (
    <div className="show-detail-back">
      <ActionButton asChild variant="ghost" className="-ms-3 font-bold">
        <Link
          href={origin ?? href}
          data-nav-back=""
          onClick={origin ? (event) => {
            if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return
            event.preventDefault()
            router.back()
          } : undefined}
        >
          <ArrowLeft aria-hidden="true" />
          {origin ? originLabel(origin) : label}
        </Link>
      </ActionButton>
    </div>
  )
}
