'use client'

import { useLayoutEffect } from 'react'
import { LAUNCH_SPLASH_ID, LAUNCH_SPLASH_TIMING, settleLaunchSplash } from '@/lib/launch-splash/launch-splash'

/*
 * The part of the launch animation that needs the page to have hydrated (FT-0273). The motion itself is CSS and has begun by now;
 * this only (1) settles an overlay that was left waiting, either holding for the concert cover or with no header to fly to, and
 * (2) switches the overlay off once it has finished, so nothing of it outlives the launch. It renders nothing, reads no
 * network, and never touches the page's own content.
 */
export function LaunchSplashController() {
  useLayoutEffect(() => {
    const overlay = document.getElementById(LAUNCH_SPLASH_ID)
    const state = overlay?.getAttribute('data-launch')
    if (!overlay || (state !== 'armed' && state !== 'flying' && state !== 'fading')) return
    // Hydration so late that the stylesheet's own timeout has already cleared the overlay: never bring it back.
    if (performance.now() > LAUNCH_SPLASH_TIMING.hold) {
      overlay.setAttribute('data-launch', 'done')
      return
    }
    const next = settleLaunchSplash({
      state,
      measured: overlay.style.getPropertyValue('--launch-scale') !== '',
      coverUp: document.querySelector('.launch-cover') !== null,
    })
    if (next) overlay.setAttribute('data-launch', next)
    // Switched off once it has played out (the flight is the longer of the two); the stylesheet has already hidden it by then.
    const timer = window.setTimeout(() => overlay.setAttribute('data-launch', 'done'), LAUNCH_SPLASH_TIMING.flightDelay + LAUNCH_SPLASH_TIMING.flight + 250)
    return () => window.clearTimeout(timer)
  }, [])
  return null
}
