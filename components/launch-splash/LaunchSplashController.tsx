'use client'

import { useLayoutEffect } from 'react'
import { LAUNCH_SPLASH_ID, LAUNCH_SPLASH_TIMING, planFlight, settleLaunchSplash } from '@/lib/launch-splash/launch-splash'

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
    // The header may have settled since the first measurement (fonts, safe areas, the viewport of an installed app): re-aim at the logo's
    // real place. The keyframes read these properties, so a flight already under way bends to the corrected destination.
    const aim = () => {
      const logo = document.querySelector('[data-slot="app-navigation"] .brand-mark')?.getBoundingClientRect()
      const mark = overlay.querySelector<HTMLElement>('[data-launch-flight]')
      if (!logo || !mark || !logo.width || !mark.offsetWidth || overlay.style.getPropertyValue('--launch-scale') === '') return
      const start = { x: parseFloat(overlay.style.getPropertyValue('--launch-sx')), y: parseFloat(overlay.style.getPropertyValue('--launch-sy')) }
      if (Number.isNaN(start.x) || Number.isNaN(start.y)) return
      // Only the destination is re-aimed; the start is where the native image drew the mark and never moves.
      const p = planFlight(start, logo, mark.offsetWidth)
      overlay.style.setProperty('--launch-dx', `${p.dx}px`)
      overlay.style.setProperty('--launch-dy', `${p.dy}px`)
      overlay.style.setProperty('--launch-scale', String(p.scale))
    }
    aim()
    window.addEventListener('resize', aim)
    const next = settleLaunchSplash({
      state,
      measured: overlay.style.getPropertyValue('--launch-scale') !== '',
      coverUp: document.querySelector('.launch-cover') !== null,
    })
    if (next) overlay.setAttribute('data-launch', next)
    // Switched off once it has played out (the flight is the longer of the two); the stylesheet has already hidden it by then.
    const timer = window.setTimeout(() => overlay.setAttribute('data-launch', 'done'), LAUNCH_SPLASH_TIMING.flightDelay + LAUNCH_SPLASH_TIMING.flight + 250)
    return () => {
      window.clearTimeout(timer)
      window.removeEventListener('resize', aim)
    }
  }, [])
  return null
}
