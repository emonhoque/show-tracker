import type { RecapPeriod } from '@/lib/recap-stats'

/** The period an address of the Recap page names (`?year=2024`, `?year=all`), or this year. */
export function periodOf(value: string | null | undefined, currentYear: number): RecapPeriod {
  if (value === 'all') return 'all'
  const year = /^\d{4}$/.test(value ?? '') ? Number(value) : 0
  return year >= 1900 && year <= currentYear ? year : currentYear
}

// Where the Recap page reads its three answers: the page that brings them and the component that reads them ask alike.
export const recapUrl = (period: RecapPeriod) => `/api/recap?year=${period}`
export const spendingUrl = (period: RecapPeriod) => `/api/costs/summary?year=${period}`
export const RECAP_BADGES_URL = '/api/badges?acknowledge=false'
