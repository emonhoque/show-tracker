'use client'

import Link from '@/components/PressLink'
import { usePathname } from 'next/navigation'
import { createContext, useContext } from 'react'
import { ChevronRight } from 'lucide-react'
import type { CompanionNavEvent } from '@/lib/companion/navigation'

/*
 * The member's other open companions, one tap away (V2.1.3). The navigation has one companion tab, named for the event that is
 * on now or starts next; when a concert and a festival day are both open, the page of one says the other is on too. The shell
 * supplies the list (components/AppNavigation.tsx); it is empty anywhere else and when only this event is open.
 */

export const OpenCompanions = createContext<readonly CompanionNavEvent[]>([])

export function AlsoOn() {
  const open = useContext(OpenCompanions)
  const pathname = usePathname()
  const others = open.filter((event) => event.href !== pathname)
  if (others.length === 0) return null
  return (
    <nav className="companion-also" aria-label="Also on today">
      {others.map((event) => (
        <Link key={event.id} href={event.href} className="companion-also-link">
          <span className="companion-also-kind">{event.kind === 'festival' ? 'Festival' : 'Concert'} also on</span>
          <b>{event.title}</b>
          <ChevronRight aria-hidden="true" />
        </Link>
      ))}
    </nav>
  )
}
