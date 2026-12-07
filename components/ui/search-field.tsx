"use client"

import * as React from "react"
import { Search, X } from "lucide-react"

import { cn } from "@/lib/utils"
import { IconButton } from "@/components/ui/button"
import { Input } from "@/components/ui/input"

interface SearchFieldProps
  extends Omit<React.ComponentProps<"input">, "value" | "onChange" | "type" | "aria-label"> {
  value: string
  onValueChange: (value: string) => void
  /** Accessible name of the input (also names the search landmark). */
  label: string
  /** Called after the clear button or Escape empties the field. */
  onClear?: () => void
  /** Class for the outer wrapper; `className` styles the input itself. */
  wrapperClassName?: string
}

/**
 * The one search field for Shows, Music, Merchandise, dialogs and lists:
 * leading search icon, 44px input on the shared field chrome, and a 44px
 * clear button that appears once there is text. Escape also clears.
 * Filtering is the caller's job; this component owns only the control.
 */
function SearchField({
  value,
  onValueChange,
  label,
  onClear,
  wrapperClassName,
  className,
  placeholder,
  id,
  ref,
  ...props
}: SearchFieldProps) {
  const generatedId = React.useId()
  const inputId = id ?? generatedId
  const innerRef = React.useRef<HTMLInputElement | null>(null)
  const setRef = (node: HTMLInputElement | null) => {
    innerRef.current = node
    if (typeof ref === "function") ref(node)
    else if (ref) ref.current = node
  }

  const clear = () => {
    onValueChange("")
    onClear?.()
    innerRef.current?.focus()
  }

  return (
    <div role="search" aria-label={label} data-slot="search-field" className={cn("relative min-w-0", wrapperClassName)}>
      <label htmlFor={inputId} className="sr-only">{label}</label>
      <Search aria-hidden="true" className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
      <Input
        {...props}
        id={inputId}
        ref={setRef}
        type="search"
        value={value}
        placeholder={placeholder ?? label}
        autoComplete="off"
        onChange={(event) => onValueChange(event.target.value)}
        onKeyDown={(event) => {
          props.onKeyDown?.(event)
          if (event.key === "Escape" && value) {
            event.preventDefault()
            clear()
          }
        }}
        className={cn("ps-9 pe-11 [&::-webkit-search-cancel-button]:appearance-none", className)}
      />
      {value && (
        <IconButton label="Clear search" type="button" onClick={clear} className="focus-inset absolute end-0 top-0">
          <X />
        </IconButton>
      )}
    </div>
  )
}

export { SearchField }
