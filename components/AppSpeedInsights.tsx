'use client'

import { SpeedInsights } from '@vercel/speed-insights/next'

export function AppSpeedInsights() {
  return <SpeedInsights beforeSend={event => {
    const url = new URL(event.url, window.location.origin)
    if (url.pathname.startsWith('/auth/')) return null
    return { ...event, url: url.origin + url.pathname }
  }} />
}
