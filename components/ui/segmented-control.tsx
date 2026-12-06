"use client"

import * as React from "react"

import { cn } from "@/lib/utils"

/** Shared look of a segmented group; also used by the Tabs primitive. */
export const segmentedListClasses =
  "inline-flex h-[var(--control-height)] w-fit items-stretch overflow-hidden rounded-control border border-border bg-transparent"

/** Shared look of one segment (works for buttons, tab triggers and radio labels). */
export const segmentClasses =
  "inline-flex min-w-0 flex-1 cursor-pointer items-center justify-center gap-1.5 px-3.5 text-[0.8125rem] font-semibold whitespace-nowrap text-muted-foreground transition-colors outline-none hover:bg-muted hover:text-foreground focus-visible:z-10 focus-visible:outline-2 focus-visible:outline-solid focus-visible:-outline-offset-2 focus-visible:outline-ring disabled:pointer-events-none disabled:opacity-50 [&_svg]:size-4 [&_svg]:shrink-0 not-first:border-s not-first:border-border"

export const segmentActiveClasses = "bg-accent text-selected-foreground hover:text-selected-foreground"

interface SegmentedOption<T extends string> {
  value: T
  label: React.ReactNode
  icon?: React.ReactNode
  /** Accessible name when the label is an icon only. */
  ariaLabel?: string
}

interface SegmentedControlProps<T extends string> {
  options: readonly SegmentedOption<T>[]
  value: T
  onValueChange: (value: T) => void
  /** Accessible name of the group. */
  label: string
  /** `hideLabelOnMobile` shows icons only under 640px (labels stay for assistive tech). */
  hideLabelOnMobile?: boolean
  className?: string
}

/**
 * A single-choice control for a few mutually exclusive views or modes
 * (Light/Dark/System, Comfortable/Compact). Built on native radio inputs, so
 * arrow keys, grouping and form semantics come from the platform; the
 * visible segments are their labels.
 */
function SegmentedControl<T extends string>({
  options,
  value,
  onValueChange,
  label,
  hideLabelOnMobile = false,
  className,
}: SegmentedControlProps<T>) {
  const name = React.useId()
  return (
    <div role="radiogroup" aria-label={label} data-slot="segmented-control" className={cn(segmentedListClasses, className)}>
      {options.map((option) => (
        <label
          key={option.value}
          className={cn(segmentClasses, "relative", value === option.value && segmentActiveClasses)}
        >
          <input
            type="radio"
            name={name}
            value={option.value}
            checked={value === option.value}
            aria-label={option.ariaLabel}
            onChange={() => onValueChange(option.value)}
            className="peer absolute inset-0 size-full cursor-pointer opacity-0"
          />
          {option.icon}
          <span className={cn(hideLabelOnMobile && "max-sm:sr-only")}>{option.label}</span>
          <span aria-hidden="true" className="pointer-events-none absolute inset-0 peer-focus-visible:outline-2 focus-visible:outline-solid peer-focus-visible:-outline-offset-2 peer-focus-visible:outline-ring" />
        </label>
      ))}
    </div>
  )
}

export { SegmentedControl }
export type { SegmentedOption }
