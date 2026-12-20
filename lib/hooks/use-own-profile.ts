'use client'

import { useCallback, useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import { discardAllSettingsDrafts } from '@/lib/settings-drafts-browser'

/**
 * The signed-in member's own profile (`/api/profile`). Identity comes from the session,
 * never from storage (P1-APP-10). A 401 sends the member to sign in; any other failure
 * is reported through `loadFailed` so the page can show an error with a retry instead of
 * waiting on a spinner forever.
 */
export function useOwnProfile<T>({ noCache = false, enabled = true }: { noCache?: boolean; enabled?: boolean } = {}) {
  const router = useRouter()
  const [profile, setProfile] = useState<T | null>(null)
  const [loadFailed, setLoadFailed] = useState(false)
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    // Off: the offline page (FT-0275) has no session to read and draws no profile-dependent control.
    if (!enabled) return
    let cancelled = false
    fetch('/api/profile', noCache ? { headers: { 'Cache-Control': 'no-cache' } } : undefined)
      .then(async (response) => {
        if (cancelled) return
        if (response.status === 401) {
          discardAllSettingsDrafts() // the session is gone: unsaved Settings text must not outlive it (FT-0263)
          router.push('/auth/login')
          return
        }
        if (!response.ok) throw new Error('Could not load your profile')
        const data = await response.json()
        if (!cancelled) setProfile(data)
      })
      .catch((error) => {
        console.error('Failed to load profile:', error)
        if (!cancelled) setLoadFailed(true)
      })
    return () => {
      cancelled = true
    }
  }, [router, attempt, noCache, enabled])

  const retry = useCallback(() => {
    setLoadFailed(false)
    setAttempt((previous) => previous + 1)
  }, [])
  return { profile, setProfile, loadFailed, retry }
}
