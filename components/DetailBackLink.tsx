import Link from 'next/link'
import { ArrowLeft } from 'lucide-react'
import { ActionButton } from '@/components/ui/button'

/** Shared detail-page return control (MAINT-13A): preserves each route's target with one consistent ActionButton presentation. */
export function DetailBackLink({ href = '/shows', label = 'Shows' }: { href?: string; label?: string }) {
  return (
    <div className="show-detail-back">
      <ActionButton asChild variant="ghost" className="-ms-3 font-bold">
        <Link href={href}>
          <ArrowLeft aria-hidden="true" />
          {label}
        </Link>
      </ActionButton>
    </div>
  )
}
