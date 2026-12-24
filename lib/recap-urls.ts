import type { RecapPeriod } from '@/lib/recap-stats'

// Where the Recap page reads its three answers: the page that brings them and the component that reads them ask alike.
export const recapUrl = (period: RecapPeriod) => `/api/recap?year=${period}`
export const spendingUrl = (period: RecapPeriod) => `/api/costs/summary?year=${period}`
export const RECAP_BADGES_URL = '/api/badges?acknowledge=false'
