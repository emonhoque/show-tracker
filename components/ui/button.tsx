import * as React from "react"
import { Slot } from "@radix-ui/react-slot"
import { cva, type VariantProps } from "class-variance-authority"
import { Loader2 } from "lucide-react"

import { cn } from "@/lib/utils"

/**
 * Canonical button recipe (docs/v2/DESIGN.md §12).
 *
 * - Height: 44px (`--action-control-size`) is the standard; `sm` (36px) is for
 *   dense inline rows only; under a finger its target reaches 4px over its edge,
 *   44px in all. Icon-only buttons are square at the same heights.
 * - Corner radius: `--radius-control` (8px). Icons: 16px. Label: 13px / 500.
 * - Focus: the shared ring from globals.css; no control restates it.
 * - Disabled: 50% opacity, no pointer events. Loading: spinner, aria-busy and
 *   aria-disabled: a press does nothing, and the button keeps the keyboard focus
 *   (a disabled one would lose it).
 * - `data-variant` names the variant for theme materials (app/themes/prism.css).
 * - Toggle buttons (`aria-pressed="true"`) take the selected fill and, for the
 *   bordered variant, a primary border -- the same state filter chips use, so
 *   selection is never conveyed by an unstyled attribute. (Primary and
 *   destructive are not toggles.)
 */
const buttonVariants = cva(
  "inline-flex items-center justify-center gap-1.5 whitespace-nowrap rounded-control text-[0.8125rem] font-medium transition-colors cursor-pointer select-none disabled:pointer-events-none disabled:opacity-50 aria-busy:cursor-progress aria-disabled:opacity-50 shrink-0 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-[var(--action-icon-size)]",
  {
    variants: {
      variant: {
        /** Primary: the single main action of a view or dialog. */
        default: "bg-primary-fill text-primary-foreground hover:bg-primary-hover",
        /** Destructive: irreversible actions (delete, revoke). */
        destructive: "bg-danger-fill text-on-danger hover:bg-danger-fill/90 focus-visible:outline-danger",
        /** Secondary: the standard bordered control for toolbars, rows and dialog cancel. */
        outline: "border border-input bg-field text-foreground hover:bg-accent aria-pressed:border-primary aria-pressed:bg-accent aria-pressed:text-selected-foreground",
        /** Tonal: a filled, borderless secondary for low-emphasis grouped actions. */
        secondary: "bg-secondary text-secondary-foreground hover:bg-accent aria-pressed:bg-accent aria-pressed:text-selected-foreground",
        /** Ghost: chrome-free, for icon actions and tertiary text actions. */
        ghost: "text-foreground hover:bg-accent aria-pressed:bg-accent aria-pressed:text-selected-foreground",
        link: "text-primary underline-offset-4 hover:underline h-auto min-w-0 px-0",
      },
      size: {
        default: "h-[var(--action-control-size)] min-w-[var(--action-control-size)] px-[var(--action-control-padding)]",
        sm: "relative pointer-coarse:after:absolute pointer-coarse:after:inset-x-0 pointer-coarse:after:-inset-y-1 pointer-coarse:after:content-[''] h-[var(--control-height-compact)] min-w-[var(--control-height-compact)] px-2.5",
        icon: "size-[var(--action-control-size)]",
        "icon-sm": "relative pointer-coarse:after:absolute pointer-coarse:after:-inset-1 pointer-coarse:after:content-[''] size-[var(--control-height-compact)]",
      },
    },
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  }
)

type ButtonProps = React.ComponentProps<"button"> &
  VariantProps<typeof buttonVariants> & {
    asChild?: boolean
    /** Shows a spinner, sets aria-busy and blocks interaction. Not supported with `asChild`. */
    loading?: boolean
  }

/** Also keeps a loading submit button, and Enter in its form, from sending the form again. */
const ignorePress = (event: React.MouseEvent) => {
  event.preventDefault()
  event.stopPropagation()
}

function Button({
  className,
  variant,
  size,
  asChild = false,
  loading = false,
  disabled,
  children,
  ...props
}: ButtonProps) {
  const classes = cn(buttonVariants({ variant, size, className }))

  if (asChild) {
    return <Slot data-slot="button" data-variant={variant ?? "default"} className={classes} {...props}>{children}</Slot>
  }

  return (
    <button
      data-slot="button"
      data-variant={variant ?? "default"}
      className={classes}
      disabled={disabled && !loading}
      aria-busy={loading || undefined}
      {...props}
      {...(loading && { 'aria-disabled': true, onClick: ignorePress })}
    >
      {loading && <Loader2 aria-hidden="true" className="motion-safe:animate-spin" />}
      {children}
    </button>
  )
}

/**
 * The shared toolbar / row / dialog action control (DEC-046): a Button at the
 * standard 44px size, secondary (outlined) by default. `iconOnly` makes it a
 * 44px square (`'mobile'` collapses to icon-only under 640px); an icon-only
 * control must carry an accessible name -- prefer `IconButton`, which requires one.
 */
function ActionButton({
  className,
  iconOnly,
  variant = 'outline',
  ...props
}: Omit<ButtonProps, 'size'> & { iconOnly?: boolean | 'mobile' }) {
  return (
    <Button
      {...props}
      data-slot="action-button"
      variant={variant}
      className={cn(
        iconOnly === true && "w-[var(--action-control-size)] px-0",
        iconOnly === 'mobile' && "max-sm:w-[var(--action-control-size)] max-sm:px-0",
        className,
      )}
    />
  )
}

/** Icon-only button. `label` is the required accessible name. */
function IconButton({
  label,
  variant = 'ghost',
  size = 'icon',
  ...props
}: Omit<ButtonProps, 'aria-label' | 'children'> & { label: string; children: React.ReactNode }) {
  return <Button {...props} variant={variant} size={size} aria-label={label} data-slot="icon-button" />
}

export { ActionButton, Button, IconButton, buttonVariants }
