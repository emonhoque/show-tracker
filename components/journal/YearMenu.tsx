'use client'

import { ChevronDown } from 'lucide-react'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'

/** The year of the cards at hand, which leads to any other year. */
export function YearMenu({ year, years, onJump, of = ['card', 'cards'], className = '' }: { className?: string; /** One of what is counted, and several. */ of?: readonly [string, string]; year: string; years: readonly [string, number][]; onJump: (year: string) => void }) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild><button type="button" className={`jg-year ${className}`} aria-label={`${year}, go to another year`}>{year}<ChevronDown aria-hidden="true" /></button></DropdownMenuTrigger>
      <DropdownMenuContent align="start">
        {years.map(([one, count]) => <DropdownMenuItem key={one} onSelect={() => onJump(one)}>{one}, {count} {of[count === 1 ? 0 : 1]}</DropdownMenuItem>)}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
