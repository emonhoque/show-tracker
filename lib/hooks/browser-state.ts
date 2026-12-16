'use client'

// Hydration-safe access to browser-only state via useSyncExternalStore.
// The server render and the hydration pass use the server value; React then
// re-renders with the browser value. This replaces the "setState inside
// useEffect after mount" pattern (react-hooks/set-state-in-effect).

import { useSyncExternalStore } from 'react'
import { isMobileDevice } from '@/lib/install/platform'

const noopSubscribe = () => () => {}

/** false during SSR and hydration, true afterwards (e.g. before using portals). */
export function useIsClient(): boolean {
  return useSyncExternalStore(noopSubscribe, () => true, () => false)
}

/** Live result of a CSS media query; `serverValue` during SSR and hydration. */
export function useMediaQuery(query: string, serverValue = false): boolean {
  return useSyncExternalStore(
    (onChange) => {
      const mql = window.matchMedia(query)
      mql.addEventListener('change', onChange)
      return () => mql.removeEventListener('change', onChange)
    },
    () => window.matchMedia(query).matches,
    () => serverValue,
  )
}

/** Live `navigator.onLine` status; `true` during SSR and hydration. */
export function useIsOnline(): boolean {
  return useSyncExternalStore(
    (onChange) => {
      window.addEventListener('online', onChange)
      window.addEventListener('offline', onChange)
      return () => {
        window.removeEventListener('online', onChange)
        window.removeEventListener('offline', onChange)
      }
    },
    () => navigator.onLine,
    () => true,
  )
}

/** Whether this is a phone or tablet (false during SSR and hydration, so the server and first render agree). */
export function useIsMobileDevice(): boolean {
  return useSyncExternalStore(
    noopSubscribe,
    () => isMobileDevice({ userAgent: navigator.userAgent ?? '', maxTouchPoints: navigator.maxTouchPoints ?? 0 }),
    () => false,
  )
}

/** Whether the Web Share API is available (false during SSR and hydration). */
export function useCanShare(): boolean {
  return useSyncExternalStore(
    noopSubscribe,
    () => typeof navigator !== 'undefined' && typeof navigator.share === 'function',
    () => false,
  )
}
