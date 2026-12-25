import { isInstalledMode } from '@/lib/install/client'

/*
 * The installed app's one offer of notifications (FT-0380): on an iPhone they work only there, and a member who adds the app after the
 * welcome would otherwise never be told. Kept per device in this browser's storage, because the answer belongs to the device.
 */
const KEY = 'show-tracker.app-notifications-offered'

const store = () => { try { return window.localStorage } catch { return null } }

/** Notifications are neither allowed nor blocked here yet, in the installed app. Asks the browser only, never the server. */
export const notificationsUndecided = () => isInstalledMode() && 'Notification' in window && Notification.permission === 'default'

/** False also when this browser cannot remember an answer: the offer would come back on every visit. */
export function appOfferOpen(): boolean {
  if (!notificationsUndecided()) return false
  const storage = store()
  if (!storage) return false
  try {
    if (storage.getItem(KEY)) return false
    storage.setItem(`${KEY}.probe`, '1')
    storage.removeItem(`${KEY}.probe`)
    return true
  } catch {
    return false
  }
}

/** Seen or answered: never offered again on this device. Does nothing in a browser tab, which is not where the offer is made. */
export function recordAppOffer() {
  if (!isInstalledMode()) return
  try { store()?.setItem(KEY, '1') } catch { /* asked again at worst */ }
}
