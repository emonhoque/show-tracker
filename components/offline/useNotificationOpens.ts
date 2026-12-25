'use client'

import { useEffect } from 'react'
import { useRouter } from 'next/navigation'

/** Sent by public/sw.js with the path of a notification the member tapped; answered on the port when this window opens it itself. */
export const OPEN_PATH = 'open-path'

/**
 * A tapped notification opens inside the window that is already there, like any link in the application. A window already on that page
 * must show what is new, so it asks to be loaded; one that does not answer (still starting, signed out, the offline page) is loaded too.
 */
export function useNotificationOpens(active: boolean) {
  const router = useRouter()
  useEffect(() => {
    if (!active || !('serviceWorker' in navigator)) return
    const workers = navigator.serviceWorker
    const open = (event: MessageEvent<{ type?: string; path?: unknown }>) => {
      const path = event.data?.type === OPEN_PATH ? event.data.path : null
      // The worker checked it (safePath); a message is checked again here all the same.
      if (typeof path !== 'string' || !/^\/(?![/\\])/.test(path) || !event.ports[0]) return
      const target = new URL(path, window.location.href)
      const here = target.origin === window.location.origin && target.pathname !== window.location.pathname
      event.ports[0].postMessage(here ? 'opening' : 'load')
      if (!here) return
      router.push(path)
    }
    workers.addEventListener('message', open)
    return () => workers.removeEventListener('message', open)
  }, [active, router])
}
