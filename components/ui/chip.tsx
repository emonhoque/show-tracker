import * as React from "react"

import { cn } from "@/lib/utils"

/**
 * Filter chips: the canonical pill-shaped toggle for narrowing a list
 * (category, status, person, year). 36px tall (`--chip-height`), 13px/600,
 * a bordered `--card` surface; selected adds the primary border and the
 * `--accent` fill. The state is `aria-pressed`, so it is announced as a
 * toggle button. Chips are a deliberately denser family than 44px buttons.
 */
function FilterChip({
  selected,
  count,
  icon,
  className,
  children,
  ...props
}: Omit<React.ComponentProps<"button">, "aria-pressed"> & {
  selected: boolean
  /** Optional trailing count (e.g. items in a category). */
  count?: React.ReactNode
  icon?: React.ReactNode
}) {
  return (
    <button
      type="button"
      data-slot="filter-chip"
      aria-pressed={selected}
      className={cn(
        "inline-flex h-[var(--chip-height)] shrink-0 cursor-pointer items-center gap-1.5 rounded-full border border-border bg-card px-3 text-[0.8125rem] font-semibold whitespace-nowrap text-muted-foreground transition-colors outline-none hover:bg-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-offset-2 focus-visible:outline-ring disabled:pointer-events-none disabled:opacity-50 aria-pressed:border-primary aria-pressed:bg-accent aria-pressed:text-selected-foreground aria-pressed:hover:text-selected-foreground [&_svg]:size-3.5 [&_svg]:shrink-0",
        className,
      )}
      {...props}
    >
      {icon}
      {children}
      {count !== undefined && (
        <span className="text-xs font-medium text-muted-foreground tabular-nums">{count}</span>
      )}
    </button>
  )
}

/**
 * A labelled group of chips. `scroll` makes a single horizontally scrolling
 * row that bleeds to the 16px page gutter (use inside a standard page
 * container); otherwise chips wrap.
 */
function ChipGroup({
  label,
  scroll = false,
  className,
  ...props
}: Omit<React.ComponentProps<"div">, "role" | "aria-label"> & { label: string; scroll?: boolean }) {
  return (
    <div
      role="group"
      aria-label={label}
      data-slot="chip-group"
      className={cn(
        "flex gap-1.5",
        scroll
          ? "-mx-4 overflow-x-auto px-4 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
          : "flex-wrap",
        className,
      )}
      {...props}
    />
  )
}

export { ChipGroup, FilterChip }
