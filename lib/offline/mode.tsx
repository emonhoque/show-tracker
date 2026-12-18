'use client'

import { createContext, useContext } from 'react'

/*
 * Offline mode (FT-0275): set by the offline page (components/offline/OfflineShell.tsx) around the pages it draws from the
 * saved copy. Every control that would change something on the server reads it and is not offered: offline is read-only,
 * with no queue, no later sending and no merging (owner decision, FT-0275). The offline page also refuses every non-GET
 * request itself, so a control that missed this context still cannot send anything.
 */

export interface OfflineMode {
  /** When this device last received the copy shown. */
  savedAt: string
}

export const READ_ONLY_MESSAGE = 'Connect to the internet to make changes.'

const OfflineModeContext = createContext<OfflineMode | null>(null)

export const OfflineModeProvider = OfflineModeContext.Provider

/** The offline mode around this component, or null on the ordinary online pages. */
export function useOfflineMode(): OfflineMode | null {
  return useContext(OfflineModeContext)
}
