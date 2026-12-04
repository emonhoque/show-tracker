import * as React from "react"
import { ChevronDown } from "lucide-react"

import { cn } from "@/lib/utils"
import { fieldClasses } from "@/components/ui/input"

/**
 * The canonical select control: the platform `<select>` (full keyboard,
 * type-ahead, mobile pickers and form support) wearing the shared field
 * chrome plus a chevron. It replaces the former hand-built listbox, which had
 * no keyboard or screen-reader semantics. Use `<option>` children; native
 * options cannot contain icons, so keep labels plain text.
 *
 * For action menus (not value pickers) use the DropdownMenu primitive.
 */
function NativeSelect({
  className,
  wrapperClassName,
  children,
  ...props
}: React.ComponentProps<"select"> & { wrapperClassName?: string }) {
  return (
    <div data-slot="select" className={cn("relative min-w-0", wrapperClassName)}>
      <select
        data-slot="select-control"
        className={cn(fieldClasses, "h-[var(--control-height)] cursor-pointer appearance-none truncate ps-3 pe-9", className)}
        {...props}
      >
        {children}
      </select>
      <ChevronDown
        aria-hidden="true"
        className="pointer-events-none absolute end-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
      />
    </div>
  )
}

export { NativeSelect }
