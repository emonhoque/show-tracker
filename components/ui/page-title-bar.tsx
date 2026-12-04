import type { ReactNode } from "react"

import { cn } from "@/lib/utils"

/**
 * The shared page header for top-level views (Shows, Music): the page title at
 * the start and the page's primary action(s) at the end. Its surface behaviour
 * is the one `.app-page-header` standard in `app/globals.css`:
 *
 * - under 1024px: sticky, full-bleed, opaque `--card` surface with the safe-area
 *   insets, so scrolling content never shows through;
 * - from 1024px: static, transparent, same alignment, with the divider kept.
 *
 * Search, filters and view switches are NOT part of the header; they sit in the
 * page's toolbar below it and scroll normally. Profile uses the same
 * `.app-page-header` class on its subsection navigation (components/ProfileTabs).
 * Pages never restyle the header; layout differences belong in the toolbar.
 */
function PageTitleBar({
  title,
  actions,
  className,
}: {
  title: ReactNode
  /** Primary action(s), usually one 44px Button or modal trigger. */
  actions?: ReactNode
  className?: string
}) {
  return (
    <header data-slot="page-title-bar" className={cn("app-page-header", className)}>
      <h1 className="min-w-0 text-2xl font-label [overflow-wrap:anywhere]">{title}</h1>
      {actions && <div className="flex shrink-0 items-center gap-2">{actions}</div>}
    </header>
  )
}

export { PageTitleBar }
