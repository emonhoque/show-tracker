import type { ReactNode } from "react"

import { cn } from "@/lib/utils"

/**
 * The shared page header for top-level views (Shows, Music): the page title at
 * the start and the page's primary action(s) at the end. Its surface behaviour
 * is the one `.app-page-header` standard in `app/globals.css`: static and
 * transparent with a bottom divider at every width so it scrolls with page
 * content while the global shell bar stays pinned above it.
 *
 * Search, filters and view switches are NOT part of the header; they sit in the
 * page's toolbar below it and scroll normally. The Profile sections use it with
 * a way back on phones, as Settings does, and the same `.app-page-header` class on their tabs from
 * 760px (components/ProfileShell, components/ProfileTabs).
 * Pages never restyle the header; layout differences belong in the toolbar.
 */
function PageTitleBar({
  title,
  titleId,
  actions,
  leading,
  className,
}: {
  title: ReactNode
  /** Names the heading and lets a script move focus to it, for a page that changes without leaving the layout (Settings). */
  titleId?: string
  /** Primary action(s), usually one 44px Button or modal trigger. */
  actions?: ReactNode
  /** The way back, before the title, on a page that belongs to another one (the Profile sections). */
  leading?: ReactNode
  className?: string
}) {
  return (
    <header data-slot="page-title-bar" className={cn("app-page-header", className)}>
      {leading}
      <h1 id={titleId} tabIndex={titleId ? -1 : undefined} className="min-w-0 flex-1 basis-32 text-2xl font-label [overflow-wrap:anywhere]">{title}</h1>
      {actions && <div className="flex shrink-0 items-center gap-2">{actions}</div>}
    </header>
  )
}

export { PageTitleBar }
