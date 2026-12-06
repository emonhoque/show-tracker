import * as React from "react"
import { cva, type VariantProps } from "class-variance-authority"

import { cn } from "@/lib/utils"

/**
 * Badges are small, non-interactive labels and status indicators:
 * 12px/700, `--radius-chip`, tinted from the semantic tokens so every theme
 * and appearance keeps contrast. Colour is never the only signal -- always
 * pair a status with its text (and optionally the dot).
 */
const badgeVariants = cva(
  "inline-flex w-fit shrink-0 items-center gap-1 rounded-chip px-1.5 py-0.5 text-xs font-bold leading-tight whitespace-nowrap [&_svg]:size-3 [&_svg]:shrink-0",
  {
    variants: {
      variant: {
        neutral: "bg-surface-raised text-foreground",
        outline: "border border-border text-muted-foreground",
        primary: "bg-primary-fill text-primary-foreground",
        success: "bg-success/15 text-success",
        warning: "bg-warning/15 text-warning",
        danger: "bg-danger/12 text-danger",
        /** Informational / in-progress status (e.g. pending). */
        info: "bg-primary/12 text-primary",
        /** Translucent chip for text laid over artwork (flags, photo counts). */
        overlay: "rounded-full bg-card/90 px-2 py-[3px] text-[0.6875rem] text-foreground shadow-[0_0_0_1px_color-mix(in_srgb,var(--foreground)_10%,transparent)] [&_svg]:size-3",
      },
    },
    defaultVariants: { variant: "neutral" },
  }
)

function Badge({
  className,
  variant,
  dot = false,
  children,
  ...props
}: React.ComponentProps<"span"> & VariantProps<typeof badgeVariants> & {
  /** Leading status dot in the badge's own colour. */
  dot?: boolean
}) {
  return (
    <span data-slot="badge" className={cn(badgeVariants({ variant }), className)} {...props}>
      {dot && <span aria-hidden="true" className="size-1.5 rounded-full bg-current" />}
      {children}
    </span>
  )
}

export { Badge, badgeVariants }
