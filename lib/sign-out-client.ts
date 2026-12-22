'use client'

import { signOut } from '@/app/auth/actions'
import { clearAllRecentlyViewed } from '@/components/search/RecentlyViewed'
import { forgetThisDevice } from '@/lib/notifications/push-client'
import { clearOfflineCopy } from '@/lib/offline/store'
import { clearAllPassportSeen } from '@/lib/passport-seen'
import { discardAllSettingsDrafts } from '@/lib/settings-drafts-browser'

/**
 * The one way a member signs out of this device (FT-0354): the account menu and Settings both call it, so they cannot drift.
 * It clears what this browser holds for the member, then ends this device's session only (`signOut` uses scope 'local').
 * Returns an error message, or never returns when the sign-out redirects to the sign-in page.
 */
export async function signOutThisDevice(): Promise<string> {
  // FT-0227: the next person on a shared device must never be sent this member's notifications. Best effort and time-boxed.
  await forgetThisDevice()
  // FT-0275: nor see this member's saved shows. Local, so it works offline too.
  await clearOfflineCopy()
  clearAllRecentlyViewed()
  clearAllPassportSeen() // FT-0202: which Passport stamps this member has seen being stamped
  discardAllSettingsDrafts() // FT-0263: unsaved Settings text goes with the session
  return signOut()
}
