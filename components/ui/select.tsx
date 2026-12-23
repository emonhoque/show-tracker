"use client"

import * as React from "react"
import { ChevronDown, ChevronRight } from "lucide-react"

import { cn } from "@/lib/utils"
import { fieldClasses } from "@/components/ui/input"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"

/**
 * The canonical select control: the platform `<select>` (full keyboard,
 * type-ahead, mobile pickers and form support) wearing the shared field
 * chrome plus a chevron. It replaces the former hand-built listbox, which had
 * no keyboard or screen-reader semantics. Use `<option>` children; native
 * options cannot contain icons, so keep labels plain text.
 *
 * For action menus (not value pickers) use the DropdownMenu primitive. For a
 * value picker that sits inside a dialog or has many or grouped options, use
 * `MenuSelect` below.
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

interface MenuSelectOption {
  value: string
  label: string
}

interface MenuSelectGroup {
  /** Visible group heading. Omit for an unlabelled group. */
  label?: string
  options: readonly MenuSelectOption[]
  /**
   * Makes the heading a show/hide control that leaves the list open. The
   * caller owns the state and passes only the options to list right now.
   */
  toggle?: { label: string; open: boolean; onToggle: () => void }
}

/**
 * A value picker whose option list is drawn in the page (a DropdownMenu with
 * radio items) instead of by the browser. A native `<select>` popup belongs to
 * the browser or operating system: CSS cannot size or position it, and inside a
 * dialog on a short or narrow screen it can extend past the visible viewport.
 * This list is capped to the space Radix measures between the field and the
 * viewport edge (`--radix-dropdown-menu-content-available-height`), scrolls
 * inside that cap, is as wide as the field, and keeps every option reachable.
 *
 * Same field chrome, 44px height and chevron as `NativeSelect`, and it works
 * with `Field` (id, `aria-describedby`, `aria-invalid` reach the trigger). Keyboard
 * (arrows, Home/End, type-ahead, Enter or Space to choose, Escape to close) and
 * focus return to the trigger are handled by the menu primitive. A long list opens scrolled to the current option.
 * Use `NativeSelect` for short ungrouped lists outside dialogs where the platform
 * picker is preferred.
 */
function MenuSelect({
  value,
  onValueChange,
  groups,
  placeholder,
  disabled,
  className,
  wrapperClassName,
  ...props
}: Omit<React.ComponentProps<"button">, "value" | "onChange" | "children"> & {
  value: string
  onValueChange: (value: string) => void
  groups: readonly MenuSelectGroup[]
  /** Shown when `value` matches no option. */
  placeholder?: string
  wrapperClassName?: string
}) {
  const selected = groups.flatMap((group) => group.options).find((option) => option.value === value)
  // Stable, so it runs when the list opens and not again when a section is toggled.
  // A <label> names the trigger and hides its text from screen readers, so the current value is its description.
  const valueId = React.useId()
  const scrollToSelected = React.useCallback((node: HTMLDivElement | null) => node?.scrollIntoView({ block: "nearest" }), [])
  return (
    <div data-slot="select" className={cn("relative min-w-0", wrapperClassName)}>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button
            type="button"
            data-slot="select-control"
            disabled={disabled}
            className={cn(
              fieldClasses,
              "flex h-[var(--control-height)] cursor-pointer items-center truncate ps-3 pe-9 text-start",
              className
            )}
            {...props}
            aria-describedby={[props["aria-describedby"], valueId].filter(Boolean).join(" ")}
          >
            <span id={valueId} className="truncate">{selected?.label ?? placeholder ?? ""}</span>
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent
          align="start"
          collisionPadding={8}
          className="w-(--radix-dropdown-menu-trigger-width) min-w-0"
        >
          <DropdownMenuRadioGroup value={value} onValueChange={onValueChange}>
            {groups.map((group, index) => (
              <React.Fragment key={group.label ?? index}>
                {index > 0 && <DropdownMenuSeparator />}
                {group.toggle ? (
                  <DropdownMenuItem
                    aria-expanded={group.toggle.open}
                    className="min-h-[var(--control-height)] text-xs font-medium text-muted-foreground"
                    onSelect={(event) => { event.preventDefault(); group.toggle?.onToggle() }}
                  >
                    <ChevronRight aria-hidden="true" className={cn("transition-transform motion-reduce:transition-none", group.toggle.open && "rotate-90")} />
                    {group.toggle.label}
                  </DropdownMenuItem>
                ) : group.label && (
                  <DropdownMenuLabel className="text-xs font-medium text-muted-foreground">{group.label}</DropdownMenuLabel>
                )}
                {group.options.map((option) => (
                  <DropdownMenuRadioItem
                    key={option.value}
                    value={option.value}
                    className="min-h-[var(--control-height)] text-base md:text-sm"
                    // A long list opens scrolled to the current option.
                    ref={option.value === value ? scrollToSelected : undefined}
                  >
                    {option.label}
                  </DropdownMenuRadioItem>
                ))}
              </React.Fragment>
            ))}
          </DropdownMenuRadioGroup>
        </DropdownMenuContent>
      </DropdownMenu>
      <ChevronDown
        aria-hidden="true"
        className="pointer-events-none absolute end-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
      />
    </div>
  )
}

export { MenuSelect, NativeSelect }
export type { MenuSelectGroup, MenuSelectOption }
