'use client'

import { useEffect } from 'react'
import { COMPANION_REFRESH } from '@/lib/companion/navigation'
import { useNotificationOpens } from '@/components/offline/useNotificationOpens'
import { guardDrafts } from '@/lib/journal/drafts'
import { dropKept } from '@/lib/kept/store'
import { checkSessionEnded } from '@/lib/member-session'
import { readOfflineCopy } from '@/lib/offline/store'
import { OFFLINE_SHELL_ID, syncOfflineCopy } from '@/lib/offline/sync'

/*
 * Keeps the device's offline copy current while the online application is open (FT-0275). Mounted once in the root layout.
 * Signed in: refreshes a moment after the page opens, when it returns to the foreground, when the connection comes back, a moment
 * after an RSVP or plan changes, and every few minutes while visible; each refresh is skipped unless due (lib/offline/sync.ts).
 * Signed out: a copy left on the device is checked once with the server, which answers 401 and the copy is deleted
 * (an Auth outage answers 503 and the copy stays). Does nothing on the offline page, which refreshes by itself.
 */

const CHECK_EVERY_MS = 5 * 60_000
const AFTER_CHANGE_MS = 2_000
/** The first check waits until the page that was opened has asked for its own data: the copy is for later, the page is for now. */
const AFTER_OPENING_MS = 3_000

export function OfflineSync({ signedIn }: { signedIn: boolean }) {
  useNotificationOpens(signedIn)
  useEffect(() => { void guardDrafts(signedIn, ownNumber) }, [signedIn])
  useEffect(() => {
    if (typeof window === 'undefined' || document.getElementById(OFFLINE_SHELL_ID)) return
    if (!signedIn) {
      // The kept answers go with the copy when the server confirms it (clearOfflineCopy); without a copy, at once.
      void readOfflineCopy().then((copy) => { void (copy.status === 'ok' ? syncOfflineCopy({ force: true }) : dropKept(null)) })
      void checkSessionEnded()
      return
    }
    let changeTimer: ReturnType<typeof setTimeout> | undefined
    const due = () => { if (document.visibilityState === 'visible') void syncOfflineCopy() }
    const now = () => void syncOfflineCopy({ force: true })
    const soon = () => {
      if (changeTimer) clearTimeout(changeTimer)
      changeTimer = setTimeout(now, AFTER_CHANGE_MS)
    }
    const opening = setTimeout(() => void syncOfflineCopy().then(rememberShell), AFTER_OPENING_MS)
    const interval = setInterval(due, CHECK_EVERY_MS)
    document.addEventListener('visibilitychange', due)
    window.addEventListener('online', now)
    window.addEventListener(COMPANION_REFRESH, soon)
    return () => {
      clearTimeout(opening)
      if (changeTimer) clearTimeout(changeTimer)
      clearInterval(interval)
      document.removeEventListener('visibilitychange', due)
      window.removeEventListener('online', now)
      window.removeEventListener(COMPANION_REFRESH, soon)
    }
  }, [signedIn])
  return null
}

/** The member of this session, for the unfinished journal cards on this device. Asked only where there are any. */
async function ownNumber(): Promise<string | null> {
  const response = await fetch('/api/profile', { cache: 'no-store' })
  const profile = response.ok ? await response.json() as { id?: string } : null
  return profile?.id ?? null
}

/**
 * After a successful refresh: asks the service worker to make sure the offline page is stored (it is normally stored when the
 * worker installs; this repairs an install that could not reach it), and asks the browser to keep the site's storage when
 * the application is installed (Chromium and Safari decide silently; Firefox would ask, so it is not asked there).
 */
function rememberShell(outcome: string) {
  if (outcome !== 'saved' && outcome !== 'unchanged') return
  try {
    navigator.serviceWorker?.controller?.postMessage({ type: 'offline-shell' })
  } catch {
    // The worker stores it at its next install.
  }
  const installed = window.matchMedia?.('(display-mode: standalone)').matches || (navigator as Navigator & { standalone?: boolean }).standalone === true
  if (installed && !/firefox/i.test(navigator.userAgent) && navigator.storage?.persist) {
    void navigator.storage.persisted?.().then((persisted) => (persisted ? undefined : navigator.storage.persist())).catch(() => undefined)
  }
}
