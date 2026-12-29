'use client'

import { unstable_rethrow } from 'next/navigation'
import { signOut } from '@/app/auth/actions'
import { beginLeaving, draftsAtRisk, endLeaving } from '@/lib/journal/drafts'
import { forgetMember, goToSignIn } from '@/lib/member-session'
import { forgetThisDevice } from '@/lib/notifications/push-client'
import { clearOfflineCopy } from '@/lib/offline/store'
import { readSavedReview } from '@/lib/show-import/recovery'
import { unsavedWork } from '@/lib/unsaved-work'

const NOT_REACHED = 'You could not be signed out. Check your connection and try again.'

/**
 * The one way a member signs out of this device (FT-0354): the account menu and Settings both call it, so they cannot drift.
 * It ends this device's session only (`signOut` uses scope 'local'), which is the session of every tab of this browser: all of them go
 * to the sign-in page (lib/member-session.ts). Returns an error message, or never returns once the member is signed out. Without a
 * connection the member stays signed in, so nothing is cleared: the saved shows are what they have left.
 *
 * What a sign-out would lose for good is asked about first: unfinished journal cards, unsaved changes here or in another tab, and an
 * unfinished import review. Staying returns ''. All of it goes only once the server has confirmed the sign-out.
 */
export async function signOutThisDevice(): Promise<string> {
  if (!navigator.onLine) return NOT_REACHED
  const [cards, work] = await Promise.all([draftsAtRisk(), unsavedWork()])
  const atRisk = { ...cards, here: work.here, elsewhere: work.elsewhere, review: !work.asked && savedReview() }
  if (atRisk.cards || atRisk.here || atRisk.elsewhere || atRisk.review) {
    const { askToLose } = await import('@/components/journal/DraftWarning')
    if (!await askToLose(atRisk)) return ''
    await beginLeaving()
  }
  // FT-0227: the next person on a shared device must never be sent this member's notifications. Best effort and time-boxed.
  await forgetThisDevice()
  // FT-0275: nor see this member's saved shows. Local, so it works offline too.
  await clearOfflineCopy()
  try {
    const refused = await signOut()
    await endLeaving(false)
    return refused
  } catch (error) {
    try {
      unstable_rethrow(error) // the redirect of a successful sign-out
    } catch {
      forgetMember()
      await endLeaving(true)
      goToSignIn() // a new document, not Next.js's own redirect: nothing this page holds in memory reaches the next member
      return new Promise(() => {}) // "Signing out…" until the page is gone
    }
    await endLeaving(false)
    return NOT_REACHED
  }
}

function savedReview(): boolean {
  try { return readSavedReview(window.localStorage) !== null } catch { return false }
}
