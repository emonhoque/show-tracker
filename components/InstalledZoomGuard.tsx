'use client'

import { useEffect } from 'react'

/*
 * The app installed on an iPhone or iPad no longer zooms from a pinch or a double tap on ordinary content, which left the page
 * stuck between sizes (DR-502). Only there: `navigator.standalone` is Apple's own flag, so browser tabs, desktops and Android keep
 * their zoom, and iOS's accessibility Zoom is untouched. The viewport is not locked. A picture that is there to be looked at
 * closely says so with `data-zoom`, and a page that is already zoomed can always be pinched back.
 */
export function InstalledZoomGuard() {
  useEffect(() => {
    if ((window.navigator as Navigator & { standalone?: boolean }).standalone !== true) return
    const root = document.documentElement
    root.dataset.iosApp = '' // app/globals.css: no double-tap zoom
    const pinch = (event: Event) => {
      if ((window.visualViewport?.scale ?? 1) > 1.01) return
      if (event.target instanceof Element && event.target.closest('[data-zoom]')) return
      event.preventDefault()
    }
    document.addEventListener('gesturestart', pinch, { passive: false })
    return () => {
      delete root.dataset.iosApp
      document.removeEventListener('gesturestart', pinch)
    }
  }, [])
  return null
}
