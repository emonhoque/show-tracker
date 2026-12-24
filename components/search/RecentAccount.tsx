'use client'

import { createContext } from 'react'

/** Whose recently viewed pages this device keeps and shows (RecentlyViewed.tsx). In the shell, so it brings nothing else with it. */
export const RecentAccount = createContext<string | null>(null)

export function RecentlyViewedProvider({ accountId, children }: { accountId: string | null; children: React.ReactNode }) {
  return <RecentAccount.Provider value={accountId}>{children}</RecentAccount.Provider>
}
