'use client'

import { createContext, useContext, type ReactNode } from 'react'

/** Whether Explore Show Tracker has a published guide for this member (WS-K), read once by the root layout. */
const ExploreAvailabilityContext = createContext(false)

export function ExploreAvailabilityProvider({ available, children }: { available: boolean; children: ReactNode }) {
  return <ExploreAvailabilityContext.Provider value={available}>{children}</ExploreAvailabilityContext.Provider>
}

export const useExploreAvailable = () => useContext(ExploreAvailabilityContext)
