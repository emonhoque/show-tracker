'use client'

import { SpeedInsights } from '@vercel/speed-insights/next'

export function AppSpeedInsights() {
  return <SpeedInsights beforeSend={event => {
    const url = new URL(event.url, window.location.origin)
    // Signing in, and the Journal and Studio: what someone keeps there is nobody's figure.
    if (/^\/(auth|profile\/(?:journal|studio))(\/|$)/.test(url.pathname)) return null
    return { ...event, url: url.origin + url.pathname }
  }} />
}
