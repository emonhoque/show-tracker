import type { Award } from '@/lib/achievements/present'

/**
 * The earned years of a yearly achievement, newest first (MAINT-12 §6.3). Years without an award have no chip: there
 * is no grid of locked past years. Text only, so it can sit inside a card's button.
 */
export function EditionChips({ editions, label }: { editions: readonly Award[]; label: string }) {
  const years = [...new Set(editions.map((award) => award.scopeYear).filter((year): year is number => year !== null))]
    .sort((a, b) => b - a)
  if (!years.length) return null
  return (
    <ul className="ach-chips" aria-label={label}>
      {years.map((year) => <li key={year}>{year}</li>)}
    </ul>
  )
}
