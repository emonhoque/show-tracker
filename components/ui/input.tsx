import * as React from "react"

import { cn } from "@/lib/utils"

/**
 * Shared field chrome for text inputs, textareas and selects: 44px tall,
 * `--radius-control`, the theme's field surface, edge and shadow (`fieldTones`
 * in lib/theme-registry.ts), 16px text on
 * phones (prevents iOS zoom) and 14px from `md`. Focus is the app-wide 2px
 * `--ring` outline; `aria-invalid` switches the border and outline to danger.
 */
export const fieldClasses =
  "w-full min-w-0 rounded-control border border-input bg-field text-base shadow-[var(--field-shadow)] text-foreground placeholder:text-muted-foreground selection:bg-primary-fill selection:text-primary-foreground transition-colors focus-inset aria-invalid:border-danger aria-invalid:outline-danger disabled:cursor-not-allowed disabled:opacity-50 md:text-sm"

const PICKERS: readonly unknown[] = ["date", "time", "datetime-local"]

function Input({ className, type, ...props }: React.ComponentProps<"input">) {
  // The frame is the field, so that no platform's own date control decides how wide or high it is.
  if (PICKERS.includes(type)) {
    return (
      <span
        data-slot="picker-field"
        data-focus-proxy=""
        className={cn(
          fieldClasses,
          "relative block h-[var(--control-height)] overflow-hidden has-aria-invalid:border-danger has-aria-invalid:outline-danger has-disabled:cursor-not-allowed has-disabled:opacity-50",
          className
        )}
      >
        <input type={type} data-slot="input" className="picker-input" {...props} />
      </span>
    )
  }
  return (
    <input
      type={type}
      data-slot="input"
      className={cn(
        fieldClasses,
        "flex h-[var(--control-height)] px-3 py-1 file:inline-flex file:h-7 file:border-0 file:bg-transparent file:text-sm file:font-medium file:text-foreground",
        className
      )}
      {...props}
    />
  )
}

function Textarea({ className, ...props }: React.ComponentProps<"textarea">) {
  return (
    <textarea
      data-slot="textarea"
      className={cn(fieldClasses, "block min-h-24 px-3 py-2.5 leading-body", className)}
      {...props}
    />
  )
}

export { Input, Textarea }
