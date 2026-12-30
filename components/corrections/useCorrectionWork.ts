'use client'

import { useCallback, useEffect, useState } from 'react'
import { useStartAddress } from '@/lib/hooks/use-start-address'
import type { CorrectionPage } from '@/app/api/admin/corrections/route'
import { openCorrectionsChanged } from '@/components/corrections/useOpenCorrections'
import type { AdminCorrection } from '@/lib/corrections'
import { failureText } from '@/lib/failure-text'

export const TRY_AGAIN = 'Could not save this. Try again.'

export async function readCorrections(query: Record<string, string>, signal?: AbortSignal): Promise<CorrectionPage> {
  const response = await fetch(`/api/admin/corrections?${new URLSearchParams(query)}`, { cache: 'no-store', signal })
  if (!response.ok) throw new Error('load')
  return await response.json() as CorrectionPage
}

/** "2 members notified." Whoever turned these notifications off gets none. Nothing is said when the database does not tell (before MIG-170). */
export const notifiedText = (notified: number | null) => (notified === null ? undefined : `${notified || 'No'} ${notified === 1 ? 'member' : 'members'} notified.`)

/** Closes a request, with every other one that proposes the same, and says how many members were notified. It changes no record. */
export async function answerCorrection(id: string, state: 'done' | 'declined', reason?: string): Promise<number | null> {
  const response = await fetch('/api/admin/corrections', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id, state, reason: reason?.trim() || null }) })
  const data = await response.json().catch(() => ({})) as { error?: string; notified?: number }
  if (!response.ok) throw new Error(data.error || TRY_AGAIN)
  return data.notified ?? null
}

export type WorkState = 'reading' | 'failed' | 'gone' | 'open' | 'closing' | 'done' | 'declined'
export interface CorrectionWork {
  /** The request this page was opened for (`?correction=<id>`); null without one, and until it is read. */
  correction: AdminCorrection | null
  /** null: the page was opened for itself. */
  state: WorkState | null
  error: string
  /** The record is right now: the request is resolved and its members are notified. A failure leaves the record as saved and the request pending. */
  finish: () => Promise<void>
  /** How many members were notified, once it is reviewed; null when that is not known. */
  notified: number | null
  /** It was declined from the card. */
  declined: (notified: number | null) => void
  /** Something was saved in the editor. When the record now is as the request asks, it is done; otherwise it stays open with today's value. */
  saved: () => Promise<void>
}

/**
 * An editor opened from the corrections: the request it answers, and closing it once the change is saved. The editor saves through its own request with
 * its own checks; this only names the request afterwards (V2.3.6, FT-0408). `enabled`: the caller answers for this kind of record.
 */
export function useCorrectionWork(enabled = true): CorrectionWork {
  const address = useStartAddress()
  const [asked] = useState(() => { const wanted = address().get('correction'); return wanted && /^[0-9a-f-]{36}$/i.test(wanted) ? wanted : null })
  const id = enabled ? asked : null
  const [correction, setCorrection] = useState<AdminCorrection | null>(null)
  const [state, setState] = useState<WorkState>('reading')
  const [error, setError] = useState('')
  const [notified, setNotified] = useState<number | null>(null)
  useEffect(() => {
    if (!id) return
    const request = new AbortController()
    readCorrections({ id }, request.signal).then(({ corrections: [found] }) => {
      if (request.signal.aborted) return
      setCorrection(found ?? null)
      setState(found ? 'open' : 'gone')
    }).catch(() => { if (!request.signal.aborted) setState('failed') })
    return () => request.abort()
  }, [id])
  const close = useCallback(async (one: AdminCorrection) => {
    setState('closing')
    setError('')
    try { setNotified(await answerCorrection(one.id, 'done')); setState('done'); openCorrectionsChanged() } catch (caught) { setError(failureText(caught, TRY_AGAIN)); setState('open') }
  }, [])
  const finish = useCallback(async () => { if (correction) await close(correction) }, [correction, close])
  const declined = useCallback((told: number | null) => { setNotified(told); setState('declined'); openCorrectionsChanged() }, [])
  const saved = useCallback(async () => {
    if (!id || !correction) return
    try {
      const { corrections: [now] } = await readCorrections({ id })
      if (!now) return setState('gone')
      setCorrection(now)
      if (now.met) await close(now)
    } catch { setError('Your change was saved, but the correction could not be refreshed.') }
  }, [id, correction, close])
  return { correction, state: id ? state : null, error, notified, finish, declined, saved }
}
