'use client'

import { createContext, useContext, type ReactNode } from 'react'
import type { IntroductionStatus } from '@/lib/introduction'

/**
 * The one-time introduction's status as the root layout read it for this page load (MAINT-16), for client components that
 * must not compete with it: the Home installation invitation waits for an account whose introduction was consumed before
 * this page loaded (FC-054). `null` without a session. The layout persists across client navigations, so the value is
 * this page lifetime's.
 */
const IntroductionStatusContext = createContext<IntroductionStatus | null>(null)

export function IntroductionStatusProvider({ status, children }: { status: IntroductionStatus | null; children: ReactNode }) {
  return <IntroductionStatusContext.Provider value={status}>{children}</IntroductionStatusContext.Provider>
}

export const useIntroductionStatus = () => useContext(IntroductionStatusContext)
