/*
 * Whether this device can receive push, and what to tell the member when it cannot. Pure: the browser facts are passed in,
 * so every platform case is tested. Researched December 2026: Web Push needs a service worker, the Push API and the
 * Notification API; on iPhone and iPad it works only in the web app added to the Home Screen (iOS and iPadOS 16.4 or later),
 * never in a Safari tab, and permission can only be asked from a tap. Android and desktop browsers allow it in the browser.
 * There are no silent pushes anywhere: every push shows a notification.
 */

export type PushState =
  /** The server has no push keys (not configured in this environment). */
  | 'unavailable'
  /** The browser has no Push API or no service worker (an old browser, a private window, an in-app browser, or a development build). */
  | 'unsupported'
  /** iPhone or iPad outside the installed web app: add Show Tracker to the Home Screen first. */
  | 'ios_install'
  /** The member blocked notifications for this site in the browser or system settings. */
  | 'denied'
  /** Allowed to ask: nothing is subscribed on this device yet. */
  | 'ready'
  /** This device is subscribed. */
  | 'enabled'

export interface PushFacts {
  configured: boolean
  hasApis: boolean
  ios: boolean
  installedMode: boolean
  permission: 'default' | 'granted' | 'denied' | 'unsupported'
  subscribed: boolean
}

export function pushState(facts: PushFacts): PushState {
  if (!facts.configured) return 'unavailable'
  if (facts.ios && !facts.installedMode) return 'ios_install'
  if (!facts.hasApis || facts.permission === 'unsupported') return 'unsupported'
  if (facts.permission === 'denied') return 'denied'
  return facts.permission === 'granted' && facts.subscribed ? 'enabled' : 'ready'
}

/** What the Settings page says for each state: the reason in plain words and what to do next. */
export const PUSH_COPY: Record<PushState, { title: string; detail: string }> = {
  unavailable: { title: 'Push is not available here', detail: 'This version of Show Tracker is not set up to send notifications to devices. Your Notification Center works as usual.' },
  unsupported: { title: 'This browser cannot receive push', detail: 'Use Chrome, Edge, Firefox or Safari, outside a private window and not inside another app. Your Notification Center works as usual.' },
  ios_install: { title: 'Add Show Tracker to your Home Screen first', detail: 'On iPhone and iPad, notifications work only in the installed app. In Safari tap Share, then Add to Home Screen, open Show Tracker from the Home Screen, and come back here. Needs iOS or iPadOS 16.4 or later.' },
  denied: { title: 'Notifications are blocked for this site', detail: 'Allow notifications for Show Tracker in your browser or device settings, then reload this page. Show Tracker cannot change that for you.' },
  ready: { title: 'Notifications are off on this device', detail: 'Turn them on to get the categories you choose below, even when Show Tracker is closed.' },
  enabled: { title: 'Notifications are on for this device', detail: 'You will receive the categories you choose below. Quiet hours hold them until morning.' },
}
