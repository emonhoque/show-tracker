import type { ReactNode } from 'react'
import Link from '@/components/PressLink'
import { ArrowRight } from 'lucide-react'
import { Button } from '@/components/ui/button'

/** Section title with an optional link (or control) at the trailing edge. */
export function SectionHeader({
  id,
  title,
  href,
  linkLabel,
  secondaryHref,
  secondaryLabel,
  note,
  children,
}: {
  id: string
  title: string
  href?: string
  linkLabel?: string
  /** A second text link beside the first (Also coming up: Calendar). */
  secondaryHref?: string
  secondaryLabel?: string
  /** Beside the title: a small information button. */
  note?: ReactNode
  children?: ReactNode
}) {
  return (
    <div className="home-section-header">
      <h2 id={id} className="home-section-title">{title}</h2>
      {note}
      {children}
      {href && linkLabel && (
        <Button asChild variant="ghost" className="home-section-link">
          <Link href={href}>
            {linkLabel}
            <ArrowRight aria-hidden="true" />
          </Link>
        </Button>
      )}
      {secondaryHref && secondaryLabel && (
        <Button asChild variant="ghost" className="home-section-link">
          <Link href={secondaryHref}>
            {secondaryLabel}
            <ArrowRight aria-hidden="true" />
          </Link>
        </Button>
      )}
    </div>
  )
}
