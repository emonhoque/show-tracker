'use client'

import { useEffect, useState } from 'react'
import { DEMO_UI } from '@/lib/demo/presentation'

// Asked once, whoever asks first: every show card has a menu. A failed answer is asked again the next time.
let asked: Promise<boolean> | null = null
const ask = () => (asked ??= fetch('/api/admin/show-announcements', { cache: 'no-store' })
  .then(async (response) => {
    if (!response.ok) throw new Error('not read')
    return Boolean((await response.json() as { available?: boolean }).available)
  })
  .catch(() => { asked = null; return false }))

/** Whether to offer announcing a show on Discord. `enabled` is false for anyone but a full administrator. Never in the Demo. */
export function useAnnouncementsAvailable(enabled: boolean): boolean {
  const [available, setAvailable] = useState(false)
  useEffect(() => {
    if (!enabled || DEMO_UI) return
    let listening = true
    void ask().then((answer) => { if (listening) setAvailable(answer) })
    return () => { listening = false }
  }, [enabled])
  return enabled && available
}
