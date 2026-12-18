'use client'

import { useEffect, useState, useSyncExternalStore } from 'react'

/*
 * Connection state (FT-0275). `navigator.onLine` only says whether there is a network interface: it is true on Wi-Fi with no
 * internet, behind a captive portal or with one bar of signal. So the offline page confirms the connection with one small
 * request to this site (a HEAD of the service-worker script, served from the CDN and never cached), with a short timeout,
 * and only while the page is visible. "Online" means that request came back from this site; anything else is offline.
 */

const PROBE_TIMEOUT_MS = 4_000
const PROBE_EVERY_MS = 30_000

export type Connectivity = 'checking' | 'online' | 'offline'

/** Whether this site answers now: true only for its own script, so a captive portal's page never counts. */
export async function probeConnection(timeout = PROBE_TIMEOUT_MS): Promise<boolean> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return false
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeout)
  try {
    // Same-origin credentials: a protected Preview answers only with its sign-in cookie (otherwise it redirects away).
    const response = await fetch('/sw.js', { method: 'HEAD', cache: 'no-store', credentials: 'same-origin', signal: controller.signal })
    return response.ok && !response.redirected && /javascript/i.test(response.headers.get('Content-Type') ?? '')
  } catch {
    return false
  } finally {
    clearTimeout(timer)
  }
}

function subscribeNetwork(change: () => void) {
  window.addEventListener('online', change)
  window.addEventListener('offline', change)
  return () => {
    window.removeEventListener('online', change)
    window.removeEventListener('offline', change)
  }
}

/** The browser's own view only (no request): false means certainly offline, true means possibly online. */
export function useBrowserOnline(): boolean {
  return useSyncExternalStore(subscribeNetwork, () => navigator.onLine, () => true)
}

/**
 * The confirmed state, for the offline page: checked at once, when the browser reports a network again, when the page
 * becomes visible, and every 30 seconds while it is visible and the browser thinks it is online. Never polls while hidden
 * or while the browser reports no network.
 */
export function useConfirmedConnectivity(): Connectivity {
  const [state, setState] = useState<Connectivity>('checking')
  useEffect(() => {
    let cancelled = false
    let timer: ReturnType<typeof setTimeout> | undefined
    const check = async () => {
      if (timer) clearTimeout(timer)
      if (document.visibilityState !== 'visible') return
      const online = await probeConnection()
      if (cancelled) return
      setState(online ? 'online' : 'offline')
      if (navigator.onLine) timer = setTimeout(() => void check(), PROBE_EVERY_MS)
    }
    const offline = () => { if (timer) clearTimeout(timer); setState('offline') }
    const visible = () => { if (document.visibilityState === 'visible') void check() }
    void check()
    window.addEventListener('online', check)
    window.addEventListener('offline', offline)
    document.addEventListener('visibilitychange', visible)
    return () => {
      cancelled = true
      if (timer) clearTimeout(timer)
      window.removeEventListener('online', check)
      window.removeEventListener('offline', offline)
      document.removeEventListener('visibilitychange', visible)
    }
  }, [])
  return state
}
