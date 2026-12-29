'use client'

import { useEffect, useState } from 'react'
import { CORRECTION_PERMISSIONS, mayWith, type AdminAccess } from '@/lib/permissions'

const CHANGED = 'show-tracker:corrections'
/** An answer was given: the number beside the entry is read again. */
export const openCorrectionsChanged = () => window.dispatchEvent(new Event(CHANGED))

/** How many corrections wait for this person; null while unknown, and for whoever answers none. */
export function useOpenCorrections(access: AdminAccess | null | undefined, enabled = true): number | null {
  const may = enabled && mayWith(access, CORRECTION_PERMISSIONS)
  const [open, setOpen] = useState<number | null>(null)
  useEffect(() => {
    if (!may) return
    const request = new AbortController()
    const read = () => void fetch('/api/admin/corrections?count', { cache: 'no-store', signal: request.signal }).then((response) => (response.ok ? response.json() : null))
      .then((answer: { open?: number } | null) => { if (!request.signal.aborted && typeof answer?.open === 'number') setOpen(answer.open) }).catch(() => {})
    read()
    window.addEventListener(CHANGED, read)
    return () => { request.abort(); window.removeEventListener(CHANGED, read) }
  }, [may])
  return may ? open : null
}
