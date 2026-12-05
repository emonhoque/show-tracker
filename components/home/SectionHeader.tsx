import type { ReactNode } from 'react'
import Link from 'next/link'
import { ArrowRight } from 'lucide-react'
import { Button } from '@/components/ui/button'

/** Section title with an optional link (or control) at the trailing edge. */
export function SectionHeader({
  id,
  title,
  href,
  linkLabel,
  children,
}: {
  id: string
  title: string
  href?: string
  linkLabel?: string
  children?: ReactNode
}) {
  return (
    <div className="home-section-header">
      <h2 id={id} className="home-section-title">{title}</h2>
      {children}
      {href && linkLabel && (
        <Button asChild variant="ghost" className="home-section-link">
          <Link href={href}>
            {linkLabel}
            <ArrowRight aria-hidden="true" />
          </Link>
        </Button>
      )}
    </div>
  )
}
