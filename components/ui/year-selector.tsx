'use client'

import { ChipGroup, FilterChip } from '@/components/ui/chip'

type YearSelectorProps = {
  years: readonly number[]
  label?: string
  className?: string
} & (
  | { allTime?: undefined; value: number; onValueChange: (year: number) => void }
  /** With `allTime` (the chip's text), an All time chip comes first and `value` may be 'all'. */
  | { allTime: string; value: number | 'all'; onValueChange: (year: number | 'all') => void }
)

/**
 * Year picker: a horizontally scrolling row of filter chips. Exactly one year
 * (or, where the view offers it, All time) is selected; each chip is a toggle
 * button (`aria-pressed`). Use it wherever a view is scoped to a calendar year
 * (My Shows, Badges, Recap).
 */
export function YearSelector({
  years,
  value,
  onValueChange,
  allTime,
  label = 'Year',
  className,
}: YearSelectorProps) {
  const choose = onValueChange as (year: number | 'all') => void
  return (
    <ChipGroup label={label} scroll className={className}>
      {allTime !== undefined && (
        <FilterChip selected={value === 'all'} onClick={() => choose('all')}>
          {allTime}
        </FilterChip>
      )}
      {years.map((year) => (
        <FilterChip key={year} selected={year === value} onClick={() => choose(year)} className="tabular-nums">
          {year}
        </FilterChip>
      ))}
    </ChipGroup>
  )
}
