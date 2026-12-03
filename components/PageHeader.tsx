import type { ReactNode } from 'react'
import Link from 'next/link'
import { ArrowLeft, Plus } from 'lucide-react'
import { Button } from '@/components/ui/button'

interface PageHeaderProps {
  title: string
  subtitle?: string
  titleIcon?: ReactNode
  backHref?: string
  onAddShow?: () => void
  extraButtons?: ReactNode
  offlineBanner?: boolean
}

export function PageHeader({
  title,
  subtitle,
  titleIcon,
  backHref,
  onAddShow,
  extraButtons,
  offlineBanner = false,
}: PageHeaderProps) {
  return (
    <header className="border-b border-border bg-card">
      <div className="mx-auto flex max-w-4xl items-center justify-between gap-4 px-4 py-4">
        <div className="flex min-w-0 items-center gap-2">
          {backHref && (
            <Button asChild variant="ghost" size="icon">
              <Link href={backHref} aria-label="Back">
                <ArrowLeft aria-hidden="true" />
              </Link>
            </Button>
          )}
          <div className="min-w-0">
            <h1 className="flex items-center gap-2 text-2xl font-bold">
              {titleIcon}
              {title}
            </h1>
            {subtitle && <p className="text-sm text-muted-foreground">{subtitle}</p>}
          </div>
        </div>
        {(onAddShow || extraButtons) && (
          <div className="flex shrink-0 items-center gap-2">
            {onAddShow && (
              <Button type="button" onClick={onAddShow} size="sm">
                <Plus aria-hidden="true" />
                Add Show
              </Button>
            )}
            {extraButtons}
          </div>
        )}
      </div>
      {offlineBanner && (
        <p className="border-t bg-muted px-4 py-2 text-center text-sm text-rsvp-maybe" role="status">
          You&apos;re offline. Some features may not be available.
        </p>
      )}
    </header>
  )
}
