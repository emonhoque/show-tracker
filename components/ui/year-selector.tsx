'use client'

import { ChipGroup, FilterChip } from '@/components/ui/chip'

/**
 * Year picker: a horizontally scrolling row of filter chips. Exactly one year
 * is selected; each chip is a toggle button (`aria-pressed`). Use it wherever a
 * view is scoped to a calendar year (My Shows, Badges, Recap).
 */
export function YearSelector({
  years,
  value,
  onValueChange,
  label = 'Year',
  className,
}: {
  years: readonly number[]
  value: number
  onValueChange: (year: number) => void
  label?: string
  className?: string
}) {
  return (
    <ChipGroup label={label} scroll className={className}>
      {years.map((year) => (
        <FilterChip key={year} selected={year === value} onClick={() => onValueChange(year)} className="tabular-nums">
          {year}
        </FilterChip>
      ))}
    </ChipGroup>
  )
}
