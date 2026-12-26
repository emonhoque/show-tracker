'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { useFirstAnswer } from '@/lib/page-answers'

// The member's personal calendar subscription (FT-0053), shared by Settings → Calendar and the Calendar page's Subscribe
// button. The link is a credential: it is made when the member turns the subscription on or replaces it, returned once, and
// held only in this hook's state (never stored in the browser). The server keeps a digest, so it cannot show the link again.

export interface CalendarSubscriptionStatus {
  available: boolean
  active: boolean
  last_fetched_at: string | null
  /** Present only in the response that issued it. */
  url?: string
}

export type CalendarSubscriptionState =
  | { kind: 'loading' }
  | { kind: 'unavailable'; message: string }
  | { kind: 'ready'; status: CalendarSubscriptionStatus }

const endpoint = '/api/calendar/subscription'

async function request(method: 'GET' | 'POST' | 'DELETE', signal?: AbortSignal): Promise<CalendarSubscriptionStatus> {
  const response = await fetch(endpoint, { method, cache: 'no-store', signal })
  const data = await response.json().catch(() => null)
  if (!response.ok || typeof data?.active !== 'boolean') {
    throw Object.assign(new Error(typeof data?.error === 'string' ? data.error : 'failed'), { demo: data?.demo === true, status: response.status })
  }
  return { available: data.available === true, active: data.active, last_fetched_at: data.last_fetched_at ?? null, url: typeof data.url === 'string' ? data.url : undefined }
}

/** `enabled` is false while nothing shows the subscription: it is read when something does, and read again when that comes back. */
export function useCalendarSubscription(enabled = true) {
  // Settings brings the answer with its page on a phone. One kept from an earlier visit may be of the past and is not used.
  const first = useFirstAnswer<CalendarSubscriptionStatus>(endpoint)
  const [state, setState] = useState<CalendarSubscriptionState>(() => first?.current && typeof first.data?.active === 'boolean'
    ? { kind: 'ready', status: { available: first.data.available === true, active: first.data.active, last_fetched_at: first.data.last_fetched_at ?? null } }
    : { kind: 'loading' })
  const given = useRef(state.kind === 'ready')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    if (!enabled) { given.current = false; return }
    if (given.current) return
    const controller = new AbortController()
    request('GET', controller.signal)
      // A link issued in this visit is still the member's to copy: the server cannot say it again.
      .then((status) => setState((previous) => ({ kind: 'ready', status: status.active && previous.kind === 'ready' ? { ...status, url: previous.status.url } : status })))
      .catch((failure: Error & { demo?: boolean }) => {
        if (controller.signal.aborted) return
        setState({ kind: 'unavailable', message: failure.demo ? failure.message : 'Your calendar subscription could not be loaded. Try again later.' })
      })
    return () => controller.abort()
  }, [enabled])

  /** Turn on or replace the link (POST), or turn the subscription off (DELETE). Resolves true when it worked. */
  const run = useCallback(async (method: 'POST' | 'DELETE') => {
    setBusy(true)
    setError('')
    try {
      const status = await request(method)
      setState({ kind: 'ready', status })
      return true
    } catch (failure) {
      setError(failure instanceof Error && failure.message !== 'failed' ? failure.message : 'Your calendar subscription could not be updated. Try again.')
      return false
    } finally {
      setBusy(false)
    }
  }, [])

  return { state, busy, error, clearError: useCallback(() => setError(''), []), run }
}

export type CalendarSubscription = ReturnType<typeof useCalendarSubscription>
