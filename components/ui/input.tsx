import * as React from "react"

import { cn } from "@/lib/utils"

/**
 * Shared field chrome for text inputs, textareas and selects: 44px tall,
 * `--radius-control`, `--input` border on the `--card` surface, 16px text on
 * phones (prevents iOS zoom) and 14px from `md`. Focus is the app-wide 2px
 * `--ring` outline; `aria-invalid` switches the border and outline to danger.
 */
export const fieldClasses =
  "w-full min-w-0 rounded-control border border-input bg-card text-base text-foreground placeholder:text-muted-foreground selection:bg-primary-fill selection:text-primary-foreground transition-colors outline-none focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-offset-2 focus-visible:outline-ring aria-invalid:border-danger aria-invalid:outline-danger disabled:cursor-not-allowed disabled:opacity-50 md:text-sm"

function Input({ className, type, ...props }: React.ComponentProps<"input">) {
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
