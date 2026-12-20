import * as React from "react"
import { AlertCircle, type LucideIcon } from "lucide-react"

import { cn } from "@/lib/utils"
import { Button } from "@/components/ui/button"

/**
 * One shared layout for "nothing here" and "something failed": a dashed card
 * surface, a 52px icon tile, a 17px title, a short description and up to two
 * actions. Use `EmptyState` for empty and no-match results and `ErrorState`
 * for failed loads; both replace the per-page versions.
 */
function StatePanel({
  icon: Icon,
  title,
  titleAs: Title = "h2",
  description,
  tone = "neutral",
  role,
  children,
  className,
  plain = false,
}: {
  icon: LucideIcon
  title: React.ReactNode
  titleAs?: "h1" | "h2"
  description?: React.ReactNode
  tone?: "neutral" | "danger"
  role?: "alert" | "status"
  /** V2.1.6: no icon tile and no dashed frame. For a result list that simply has nothing to show (a filter with no match). */
  plain?: boolean
  /** Actions, rendered below the text. */
  children?: React.ReactNode
  className?: string
}) {
  return (
    <div
      data-slot="state-panel"
      role={role}
      className={cn(
        "grid justify-items-center gap-2.5 px-4 text-center",
        plain ? "py-8" : "rounded-card border border-dashed border-border py-10",
        className,
      )}
    >
      {!plain && (
        <span
          aria-hidden="true"
          className={cn(
            "grid size-13 place-items-center rounded-full bg-muted",
            tone === "danger" ? "text-danger" : "text-muted-foreground",
          )}
        >
          <Icon className="size-6" />
        </span>
      )}
      <Title className="text-[1.0625rem] font-bold text-foreground">{title}</Title>
      {description && <p className="max-w-md text-sm text-muted-foreground">{description}</p>}
      {children && <div className="mt-1 flex flex-wrap justify-center gap-2">{children}</div>}
    </div>
  )
}

function EmptyState({
  icon,
  title,
  description,
  actionLabel,
  onAction,
  secondaryLabel,
  onSecondary,
  className,
  plain,
}: {
  icon: LucideIcon
  title: React.ReactNode
  description?: React.ReactNode
  actionLabel?: string
  onAction?: () => void
  secondaryLabel?: string
  onSecondary?: () => void
  className?: string
  plain?: boolean
}) {
  return (
    <StatePanel icon={icon} title={title} description={description} className={className} plain={plain}>
      {actionLabel && onAction && <Button onClick={onAction}>{actionLabel}</Button>}
      {secondaryLabel && onSecondary && <Button variant="outline" onClick={onSecondary}>{secondaryLabel}</Button>}
    </StatePanel>
  )
}

function ErrorState({
  title = "Something went wrong",
  titleAs,
  description,
  onRetry,
  retryLabel = "Try again",
  className,
}: {
  title?: React.ReactNode
  titleAs?: "h1" | "h2"
  description?: React.ReactNode
  onRetry?: () => void
  retryLabel?: string
  className?: string
}) {
  return (
    <StatePanel icon={AlertCircle} tone="danger" role="alert" title={title} titleAs={titleAs} description={description} className={className}>
      {onRetry && <Button onClick={onRetry}>{retryLabel}</Button>}
    </StatePanel>
  )
}

export { EmptyState, ErrorState, StatePanel }
