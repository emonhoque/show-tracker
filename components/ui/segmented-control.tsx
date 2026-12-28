"use client"

import * as React from "react"

import { cn } from "@/lib/utils"
import { SegmentMark } from "@/components/ui/segment-mark"

/** Shared look of a segmented group; also used by the Tabs primitive. */
export const segmentedListClasses =
  "[--focus-ring-offset:-4px] isolate inline-flex h-[var(--control-height)] w-fit items-stretch rounded-control border border-input bg-transparent"

/**
 * Shared look of one segment (works for buttons, tab triggers and radio labels). Each reaches over the group's top and
 * bottom border, so its target is the full 44px; the background stops inside that edge and the border shows. The selected one
 * (`data-state="active"`) holds the SegmentMark, which replaces the lines on its two sides; the focus ring lies inside its edge.
 * On the smallest phones (360px and under) a segment is narrower, so that three words fit beside each other.
 */
export const segmentClasses =
  "relative -my-px border-y border-y-transparent bg-clip-padding inline-flex min-w-0 flex-auto cursor-pointer items-center justify-center gap-1.5 px-4 max-[22.5rem]:px-2 text-[0.8125rem] font-semibold whitespace-nowrap text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:pointer-events-none disabled:opacity-50 [&_svg]:size-4 [&_svg]:shrink-0 not-first:border-s not-first:border-s-border data-[state=active]:border-s-transparent [[data-state=active]+&]:border-s-transparent data-[state=active]:text-selected-foreground data-[state=active]:hover:bg-transparent data-[state=active]:hover:text-selected-foreground first:rounded-s-[calc(var(--radius-control)-1px)] last:rounded-e-[calc(var(--radius-control)-1px)] data-[state=active]:rounded-control"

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
 * visible segments are their labels. Where the labels still do not fit a small phone
 * they take a second line, instead of running over each other or out of the page.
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
    <div role="radiogroup" aria-label={label} data-slot="segmented-control" className={cn(segmentedListClasses, "max-w-full max-[22.5rem]:h-auto max-[22.5rem]:min-h-[var(--control-height)]", className)}>
      {options.map((option) => (
        <label
          key={option.value}
          data-focus-proxy=""
          data-state={value === option.value ? "active" : "inactive"}
          className={cn(segmentClasses, "max-[22.5rem]:text-center max-[22.5rem]:leading-tight max-[22.5rem]:whitespace-normal")}
        >
          {value === option.value && <SegmentMark />}
          <input
            type="radio"
            name={name}
            value={option.value}
            checked={value === option.value}
            aria-label={option.ariaLabel}
            onChange={() => onValueChange(option.value)}
            className="absolute inset-0 size-full cursor-pointer opacity-0"
          />
          {option.icon}
          <span className={cn(hideLabelOnMobile && "max-sm:sr-only")}>{option.label}</span>
        </label>
      ))}
    </div>
  )
}

export { SegmentedControl }
export type { SegmentedOption }
