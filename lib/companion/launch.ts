import { openCompanions, type CompanionNavEvent } from '@/lib/companion/navigation'

/*
 * Opening the installed app during a show (FT-0331, V2.1.3). A phone's home-screen icon always opens the same address, so the
 * choice is made when the app starts: if the member is Going to a show that is on (from its doors until an hour after the
 * last set), the first page of that launch is the concert, not Home. Every rule here is pure; the browser side is
 * components/companion/LaunchLanding.tsx.
 *
 *   - Going only: the events are the member's own Going shows (lib/companion/read.server.ts).
 *   - Once per launch: the first page of a session, and only when that page is Home. Tapping Home afterwards stays on Home.
 *   - A switch in Settings, on by default, kept on this device (a home-screen app belongs to a device).
 *   - Two events on at once open the one that started most recently; the other is one tap away on its page (openCompanions).
 */

export const LAUNCH_SETTING_KEY = 'st-launch-to-concert'
export const LAUNCH_SESSION_KEY = 'st-launch-checked'

/** The launch switch: on unless the member turned it off on this device. */
export const launchEnabled = (stored: string | null): boolean => stored !== 'off'

/** Where this launch should go, or null to stay on Home. */
export function launchTarget(events: readonly CompanionNavEvent[], now: Date): string | null {
  const at = now.getTime()
  const on = events.filter((event) => (event.launch ?? []).some((window) => Date.parse(window.from) <= at && at < Date.parse(window.until)))
  return openCompanions(on, now)[0]?.href ?? null
}

/** Whether this is the one moment a launch may redirect: the first look in a session, installed, on Home, switched on. */
export function mayLaunch(state: { pathname: string; standalone: boolean; enabled: boolean; checked: boolean }): boolean {
  return state.standalone && state.enabled && !state.checked && state.pathname === '/'
}
