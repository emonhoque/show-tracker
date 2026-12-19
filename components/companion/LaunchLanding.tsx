'use client'

import { useEffect, useLayoutEffect, useState } from 'react'
import { usePathname, useRouter } from 'next/navigation'
import './launch.css'
import type { CompanionNavEvent } from '@/lib/companion/navigation'
import { LAUNCH_SESSION_KEY, LAUNCH_SETTING_KEY, launchEnabled, launchTarget, mayLaunch } from '@/lib/companion/launch'

/*
 * Opening the installed app while a show is on (FT-0331). On the first page of a launch, if that page is Home and the member is
 * Going to a show that is on (from its doors until an hour after the last set), the app replaces Home with the concert; a
 * brief "Opening your concert" cover keeps Home from flashing. It decides once per launch: a browser session lasts as long as
 * the installed app's process, so a cold launch decides again and a resume or the Home tab does not. It reads only what the
 * shell already has (the member's Going shows, rendered on the server), so it never waits for the network and still works
 * from the saved copy without a connection. The rules are in lib/companion/launch.ts.
 */

const isInstalled = () => {
  try {
    return window.matchMedia('(display-mode: standalone)').matches || (navigator as Navigator & { standalone?: boolean }).standalone === true
  } catch {
    return false
  }
}

export function LaunchLanding({ events, signedIn }: { events: readonly CompanionNavEvent[]; signedIn: boolean }) {
  const pathname = usePathname()
  const router = useRouter()
  const [opening, setOpening] = useState(false)

  useLayoutEffect(() => {
    if (!signedIn) return
    let checked = false
    let enabled = true
    try {
      checked = window.sessionStorage.getItem(LAUNCH_SESSION_KEY) === '1'
      enabled = launchEnabled(window.localStorage.getItem(LAUNCH_SETTING_KEY))
    } catch {
      // Storage refused: stay on Home, as before.
      return
    }
    if (checked) return
    // The first look of the session is the only one that counts, whatever it finds.
    try { window.sessionStorage.setItem(LAUNCH_SESSION_KEY, '1') } catch { return }
    if (!mayLaunch({ pathname, standalone: isInstalled(), enabled, checked })) return
    const target = launchTarget(events, new Date())
    if (!target) return
    // The cover goes up before the first paint; the redirect itself is the router's.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setOpening(true)
    router.replace(target)
    // The first look happens once, on mount.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // The cover comes down when the concert is on screen (the path is no longer Home), or after a few seconds if something stopped it.
  useEffect(() => {
    if (!opening) return
    const timer = setTimeout(() => setOpening(false), 6000)
    return () => clearTimeout(timer)
  }, [opening])

  // Once the concert is on screen the cover is done for good: coming back to Home later must not bring it back.
  if (opening && pathname !== '/') setOpening(false)
  if (!opening) return null
  return (
    <div className="launch-cover" role="status" aria-live="polite">
      <span className="launch-cover-dot" aria-hidden="true" />
      <p>Opening your concert…</p>
    </div>
  )
}
