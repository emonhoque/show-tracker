import { browserSignals, detectInstallPlatform, type InstallPlatform } from '@/lib/install/platform'
import {
  INSTALL_PREFERENCE_KEY, installed, readPreference, recordAllowsInvitation, snoozed, writePreference, neverAgain,
} from '@/lib/install/preferences'

/**
 * The browser side of installing Show Tracker (FC-054, DEC-503). Module state, so it outlives React remounts and route
 * changes: one captured install prompt per page lifetime, shared by the Home invitation, the introduction and Settings.
 *
 * Chromium fires `beforeinstallprompt` once it considers the page installable, possibly before this module has loaded.
 * `public/install-capture.js`, loaded from the root layout's <head>, keeps any event that fires first; this module adopts
 * it when it starts and listens itself from then on. Its default is prevented, so Chrome on Android does not show its own
 * mini-infobar beside ours. The event can be used once; Chromium may fire it again later.
 *
 * Installation is recorded (`installed`, which ends automatic invitations in this browser) only when the browser confirms
 * it with `appinstalled`: not when the member presses Install, accepts the dialog or reads the steps.
 */

/** What `public/install-capture.js` kept before this module loaded. */
type EarlyCapture = { prompt: Event | null; installed: boolean; adopted: boolean }
const earlyCapture = (win: Window) => (win as Window & { __showTrackerInstall?: EarlyCapture }).__showTrackerInstall

type DeferredPrompt = Event & {
  prompt: () => Promise<void>
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform?: string }>
}

export type InstallSnapshot = {
  /** A captured install prompt is ready to show. */
  canPrompt: boolean
  /** The browser confirmed installation (`appinstalled`) in this page lifetime. */
  installedHere: boolean
}

let deferred: DeferredPrompt | null = null
let installedHere = false
let snapshot: InstallSnapshot = { canPrompt: false, installedHere: false }
let started: Window | null = null
const listeners = new Set<() => void>()
const pageLoadedAt = Date.now()

function notify() {
  snapshot = { canPrompt: deferred !== null, installedHere }
  for (const listener of listeners) listener()
}

const localStore = (win: Window): Storage | null => { try { return win.localStorage } catch { return null } }

/** Starts listening, once per window. Safe to call repeatedly and on the server (no window: nothing happens). */
export function startInstallCapture(win: Window | undefined = typeof window === 'undefined' ? undefined : window) {
  if (!win || started === win) return
  started = win
  const confirmInstalled = () => {
    deferred = null
    installedHere = true
    writePreference(localStore(win), installed(Date.now()))
    notify()
  }
  win.addEventListener('beforeinstallprompt', (event) => {
    event.preventDefault()
    deferred = event as DeferredPrompt
    notify()
  })
  win.addEventListener('appinstalled', confirmInstalled)
  const early = earlyCapture(win)
  if (early && !early.adopted) {
    early.adopted = true // the early script stops keeping events: this module has them from now on
    if (early.installed) confirmInstalled()
    else if (early.prompt) { deferred = early.prompt as DeferredPrompt; notify() }
    early.prompt = null
  }
}

export function subscribeInstall(listener: () => void) {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

export const getInstallSnapshot = (): InstallSnapshot => snapshot
const serverSnapshot: InstallSnapshot = { canPrompt: false, installedHere: false }
export const getServerInstallSnapshot = (): InstallSnapshot => serverSnapshot

export type PromptOutcome = 'accepted' | 'dismissed' | 'unavailable'

/**
 * Shows the browser's own install dialog, when one was captured. Accepting it records nothing: installation is recorded
 * when the browser confirms it (`appinstalled`, above).
 */
export async function promptInstall(win: Window | undefined = typeof window === 'undefined' ? undefined : window): Promise<PromptOutcome> {
  const event = deferred
  if (!event || !win) return 'unavailable'
  deferred = null // single use
  notify()
  try {
    await event.prompt()
    const { outcome } = await event.userChoice
    return outcome === 'accepted' ? 'accepted' : 'dismissed'
  } catch {
    return 'unavailable'
  }
}

const INSTALLED_DISPLAY_MODES = ['(display-mode: standalone)', '(display-mode: window-controls-overlay)'] as const

/**
 * Whether this page runs as the installed app: the manifest's `standalone` display (or a desktop app window using
 * window controls overlay), or `navigator.standalone` on iOS. A browser tab cannot tell whether the app is installed.
 */
export function isInstalledMode(win: Window | undefined = typeof window === 'undefined' ? undefined : window): boolean {
  if (!win) return false
  try {
    if ((win.navigator as Navigator & { standalone?: boolean }).standalone === true) return true
    if (typeof win.matchMedia !== 'function') return false
    return INSTALLED_DISPLAY_MODES.some((mode) => win.matchMedia(mode).matches)
  } catch {
    return false
  }
}

/** Calls back when the running mode changes: a desktop browser can move an open page into the app's window and back. */
export function subscribeInstalledMode(listener: () => void): () => void {
  if (typeof window.matchMedia !== 'function') return () => {}
  const queries = INSTALLED_DISPLAY_MODES.map((mode) => window.matchMedia(mode))
  for (const query of queries) query.addEventListener?.('change', listener)
  return () => { for (const query of queries) query.removeEventListener?.('change', listener) }
}

export function installPlatform(win: Window | undefined = typeof window === 'undefined' ? undefined : window): InstallPlatform {
  return win ? detectInstallPlatform(browserSignals(win)) : 'unsupported'
}

export type InstallEnvironment = { platform: InstallPlatform; installedMode: boolean; canPrompt: boolean; installedHere: boolean }

export function installEnvironment(win: Window | undefined = typeof window === 'undefined' ? undefined : window): InstallEnvironment {
  return { platform: installPlatform(win), installedMode: isInstalledMode(win), ...snapshot }
}

/**
 * Whether an automatic invitation (the introduction's last step or the Home card) may be offered now. Only where it can
 * lead somewhere: a captured prompt, or iOS and iPadOS instructions. Never in installed mode, never after installing here,
 * never in Demo Mode (a 24-hour demo is not worth a place on a Home Screen), and only as the record allows.
 */
export function automaticInvitationAllowed({ demo, win = typeof window === 'undefined' ? undefined : window, visitStartedAt = pageLoadedAt }: {
  demo: boolean
  win?: Window
  /** This visit's start: the page load (this module's first evaluation). */
  visitStartedAt?: number
}): boolean {
  if (demo || !win) return false
  const environment = installEnvironment(win)
  if (environment.installedMode || environment.installedHere) return false
  const actionable = (environment.platform === 'chromium' && environment.canPrompt) || environment.platform === 'ios'
  if (!actionable) return false
  return recordAllowsInvitation(readPreference(localStore(win)), visitStartedAt)
}

/**
 * Whether this browser's storage accepts the invitation's record, checked before an automatic invitation is shown: one
 * that could not be recorded would appear on every visit. Writes and removes a probe key; never throws.
 */
export function canRecordInvitation(win: Window | undefined = typeof window === 'undefined' ? undefined : window): boolean {
  const storage = win ? localStore(win) : null
  if (!storage) return false
  try {
    const probe = `${INSTALL_PREFERENCE_KEY}.probe`
    storage.setItem(probe, '1')
    storage.removeItem(probe)
    return true
  } catch {
    return false
  }
}

/**
 * Records that an automatic invitation has been seen: it starts the 90-day wait, like Not now, until it is answered.
 * Called only once it is actually visible on screen. False: storage refused.
 */
export function recordInvitationShown(win: Window | undefined = typeof window === 'undefined' ? undefined : window, now = Date.now()): boolean {
  return win ? writePreference(localStore(win), snoozed(now)) : false
}

/** Not now: no automatic invitation for 90 days, from now. */
export function recordNotNow(win: Window | undefined = typeof window === 'undefined' ? undefined : window, now = Date.now()): boolean {
  return win ? writePreference(localStore(win), snoozed(now)) : false
}

/** Don't ask again: no automatic invitation in this browser again. */
export function recordNeverAgain(win: Window | undefined = typeof window === 'undefined' ? undefined : window, now = Date.now()): boolean {
  return win ? writePreference(localStore(win), neverAgain(now)) : false
}

/** Tests only: forget the page-lifetime state. */
export function resetInstallClientForTests() {
  deferred = null
  installedHere = false
  started = null
  listeners.clear()
  snapshot = { canPrompt: false, installedHere: false }
}

startInstallCapture()
