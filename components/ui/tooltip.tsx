"use client"

import * as React from "react"

import { cn } from "@/lib/utils"

/**
 * Lightweight tooltip for short, supplementary text on a control that already
 * has its own accessible name (icon buttons, truncated values). It opens on
 * hover and keyboard focus, closes on blur, pointer-leave or Escape (WCAG
 * 1.4.13), and is exposed through `aria-describedby`. It never carries
 * information that is not available another way, and has no interactive
 * content. Touch users get the control's own label instead.
 */
function Tooltip({
  content,
  side = "top",
  children,
  className,
}: {
  content: React.ReactNode
  side?: "top" | "bottom"
  /** Exactly one focusable element. */
  children: React.ReactElement<Record<string, unknown>>
  className?: string
}) {
  const id = React.useId()
  const [open, setOpen] = React.useState(false)
  const describedBy = [children.props["aria-describedby"] as string | undefined, id].filter(Boolean).join(" ")

  return (
    <span
      data-slot="tooltip"
      className="relative inline-flex"
      onPointerEnter={() => setOpen(true)}
      onPointerLeave={() => setOpen(false)}
      onFocus={() => setOpen(true)}
      onBlur={() => setOpen(false)}
      onKeyDown={(event) => {
        if (event.key === "Escape") setOpen(false)
      }}
    >
      {React.cloneElement(children, { "aria-describedby": describedBy })}
      <span
        id={id}
        role="tooltip"
        data-open={open}
        className={cn(
          "pointer-events-none absolute start-1/2 z-50 w-max max-w-64 -translate-x-1/2 rounded-chip bg-foreground px-2 py-1 text-xs font-medium leading-snug text-background opacity-0 transition-opacity data-[open=true]:opacity-100 motion-reduce:transition-none",
          side === "top" ? "bottom-full mb-1.5" : "top-full mt-1.5",
          className,
        )}
      >
        {content}
      </span>
    </span>
  )
}

export { Tooltip }
