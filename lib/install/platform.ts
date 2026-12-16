/**
 * Which way of installing Show Tracker this browser offers (FC-054, DEC-503). Pure: the browser facts are passed in, so
 * tests can use any user agent. Researched December 2026 (assignment record): only Chromium browsers (Chrome, Edge,
 * Samsung Internet and other Chromium builds) fire `beforeinstallprompt`; every iOS and iPadOS browser is WebKit and installs
 * through Share → Add to Home Screen (iOS 16.4 and later in browsers other than Safari); Safari on macOS Sonoma or later
 * has File → Add to Dock; Firefox for Android installs from its menu; desktop Firefox offers no prompt and no API.
 *
 * Detection is a best guess from the user agent and feature checks. Nothing here can tell whether Show Tracker is already
 * installed on the device; only the running mode of this page is known (`isInstalledMode` in ./client).
 */

export type InstallPlatform =
  /** The browser can show its own install dialog (`beforeinstallprompt` is supported, though it may not have fired yet). */
  | 'chromium'
  /** iPhone or iPad, in Safari or another browser with Add to Home Screen in its Share menu. */
  | 'ios'
  /** Safari on a Mac: File → Add to Dock (macOS Sonoma or later). */
  | 'macos-safari'
  /** Firefox for Android: Add to Home screen or Install in its menu. */
  | 'android-firefox'
  /** Nothing to offer: no install controls are shown. */
  | 'unsupported'

export type PlatformSignals = {
  userAgent: string
  /** `navigator.maxTouchPoints`: iPadOS Safari reports a Mac user agent but has touch. */
  maxTouchPoints: number
  /** `'onbeforeinstallprompt' in window`: the Chromium install prompt API exists. */
  promptApi: boolean
}

const IOS_DEVICE = /\b(iPhone|iPad|iPod)\b/
const OTHER_ENGINES = /\b(Chrome|Chromium|CriOS|Edg|EdgiOS|OPR|Firefox|FxiOS)\//

/** iPhone, iPad or iPod; iPadOS Safari reports a Mac user agent but has touch. */
export function isIosDevice({ userAgent, maxTouchPoints }: Pick<PlatformSignals, 'userAgent' | 'maxTouchPoints'>): boolean {
  return IOS_DEVICE.test(userAgent) || (/\bMacintosh\b/.test(userAgent) && maxTouchPoints > 1)
}

/** A phone or tablet (iOS or Android), where a provider's app can take over an address. Desktops are false. */
export function isMobileDevice(signals: Pick<PlatformSignals, 'userAgent' | 'maxTouchPoints'>): boolean {
  return isIosDevice(signals) || /\bAndroid\b/.test(signals.userAgent)
}

export function detectInstallPlatform({ userAgent: ua, maxTouchPoints, promptApi }: PlatformSignals): InstallPlatform {
  const mac = /\bMacintosh\b/.test(ua)
  if (IOS_DEVICE.test(ua) || (mac && maxTouchPoints > 1)) {
    // In-app browsers (a WKWebView inside another app) have no Share → Add to Home Screen and carry no "Safari/" token.
    return /\bSafari\//.test(ua) ? 'ios' : 'unsupported'
  }
  // Android System WebView (in-app browsers) exposes the prompt API but can never install.
  if (/\bAndroid\b/.test(ua) && /; wv\)/.test(ua)) return 'unsupported'
  if (promptApi) return 'chromium'
  if (/\bAndroid\b/.test(ua) && /\bFirefox\//.test(ua)) return 'android-firefox'
  if (mac && /\bVersion\/\d+/.test(ua) && /\bSafari\//.test(ua) && !OTHER_ENGINES.test(ua)) return 'macos-safari'
  return 'unsupported'
}

export function browserSignals(win: Window): PlatformSignals {
  return {
    userAgent: win.navigator.userAgent ?? '',
    maxTouchPoints: win.navigator.maxTouchPoints ?? 0,
    promptApi: 'onbeforeinstallprompt' in win,
  }
}
