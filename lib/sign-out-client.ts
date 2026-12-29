'use client'

import { unstable_rethrow } from 'next/navigation'
import { signOut } from '@/app/auth/actions'
import { clearAllRecentlyViewed } from '@/components/search/RecentlyViewed'
import { beginLeaving, draftsAtRisk, endLeaving } from '@/lib/journal/drafts'
import { forgetThisDevice } from '@/lib/notifications/push-client'
import { clearOfflineCopy } from '@/lib/offline/store'
import { clearAllPassportSeen } from '@/lib/passport-seen'
import { discardAllSettingsDrafts } from '@/lib/settings-drafts-browser'
import { clearMemberMarks } from '@/lib/this-member'

const NOT_REACHED = 'You could not be signed out. Check your connection and try again.'

/**
 * The one way a member signs out of this device (FT-0354): the account menu and Settings both call it, so they cannot drift.
 * It clears what this browser holds for the member, then ends this device's session only (`signOut` uses scope 'local').
 * Returns an error message, or never returns when the sign-out redirects to the sign-in page. Without a connection the member stays
 * signed in, so nothing is cleared: the saved shows are what they have left. Unfinished journal cards are work and pictures and not a copy of
 * something, so the member is asked first, and they are deleted only once the server has confirmed the sign-out; staying returns ''.
 */
export async function signOutThisDevice(): Promise<string> {
  if (!navigator.onLine) return NOT_REACHED
  const unfinished = await draftsAtRisk()
  if (unfinished.cards) {
    const { askToLeaveDrafts } = await import('@/components/journal/DraftWarning')
    if (!await askToLeaveDrafts(unfinished)) return ''
    await beginLeaving()
  }
  // FT-0227: the next person on a shared device must never be sent this member's notifications. Best effort and time-boxed.
  await forgetThisDevice()
  // FT-0275: nor see this member's saved shows. Local, so it works offline too.
  await clearOfflineCopy()
  clearAllRecentlyViewed()
  clearAllPassportSeen() // FT-0202: which Passport stamps this member has seen being stamped
  discardAllSettingsDrafts() // FT-0263: unsaved Settings text goes with the session
  try {
    const refused = await signOut()
    await endLeaving(false)
    return refused
  } catch (error) {
    try {
      unstable_rethrow(error) // the redirect of a successful sign-out
    } catch (redirect) {
      clearMemberMarks()
      await endLeaving(true)
      throw redirect
    }
    await endLeaving(false)
    return NOT_REACHED
  }
}
