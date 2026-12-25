'use client'

import { useEffect } from 'react'
import { recoverMissingCode } from '@/lib/missing-code'

export function ServiceWorkerRegistration() {
  useEffect(() => recoverMissingCode(), [])
  useEffect(() => {
    if (!('serviceWorker' in navigator) || !window.isSecureContext) return
    const workers = navigator.serviceWorker

    const host = location.hostname
    const local = host === 'localhost' || host.endsWith('.localhost') || /^127(?:\.\d{1,3}){3}$/.test(host) || host === '[::1]'
    if (process.env.NODE_ENV === 'production' && !local) {
      void workers.register('/sw.js', { scope: '/', updateViaCache: 'none' }).catch((error) => {
        console.error('Show Tracker service worker registration failed', error)
      })
      return
    }

    void workers.getRegistration('/').then(async (registration) => {
      const worker = registration?.active ?? registration?.waiting ?? registration?.installing
      if (worker && new URL(worker.scriptURL).pathname === '/sw.js') {
        // Replace the worker on controlled tabs. Unregistering alone leaves it in control until they close.
        await workers.register('/sw.js?retire', { scope: '/', updateViaCache: 'none' })
        return
      }
      const keys = await caches.keys()
      await Promise.all(keys.filter((key) => key.startsWith('show-tracker-')).map((key) => caches.delete(key)))
    }).catch((error) => {
      console.warn('Show Tracker service worker cleanup could not finish', error)
    })
  }, [])

  return null
}
