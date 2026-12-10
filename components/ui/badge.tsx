import * as React from "react"
import { cva, type VariantProps } from "class-variance-authority"

import { cn } from "@/lib/utils"

/**
 * Badges are small, non-interactive labels and status indicators:
 * 12px/700, `--radius-chip`, tinted from the semantic tokens so every theme
 * and appearance keeps contrast. Colour is never the only signal -- always
 * pair a status with its text (and optionally the dot). Success and warning
 * text is the status colour pulled 15% toward the foreground so it holds 4.5:1
 * on its 15% tint over every page surface, including the selected surface.
 * Danger and info text is pulled 40% toward the foreground for the same reason
 * (G-25): their plain colours measured 3.2:1 to 4.3:1 on the selected surface.
 */
const badgeVariants = cva(
  "inline-flex w-fit shrink-0 items-center gap-1 rounded-chip px-1.5 py-0.5 text-xs font-bold leading-tight whitespace-nowrap [&_svg]:size-3 [&_svg]:shrink-0",
  {
    variants: {
      variant: {
        neutral: "bg-surface-raised text-foreground",
        outline: "border border-border text-muted-foreground",
        primary: "bg-primary-fill text-primary-foreground",
        success: "bg-success/15 text-[color:color-mix(in_srgb,var(--color-success)_85%,var(--foreground))]",
        warning: "bg-warning/15 text-[color:color-mix(in_srgb,var(--color-warning)_85%,var(--foreground))]",
        danger: "bg-danger/12 text-[color:color-mix(in_srgb,var(--color-danger)_60%,var(--foreground))]",
        /** Informational / in-progress status (e.g. pending). */
        info: "bg-primary/12 text-[color:color-mix(in_srgb,var(--color-primary)_60%,var(--foreground))]",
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
