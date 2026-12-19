'use client'

import { useSyncExternalStore } from 'react'
import { MicVocal } from 'lucide-react'
import { Switch } from '@/components/ui/form'
import { LAUNCH_SETTING_KEY, launchEnabled } from '@/lib/companion/launch'

/*
 * "Open to the concert" (FT-0331): a switch kept on this device, on unless turned off. An installed app opens to the concert
 * instead of Home while a show the member is Going to is on; this turns that off for this device only.
 */

const listeners = new Set<() => void>()
const read = () => {
  try { return launchEnabled(window.localStorage.getItem(LAUNCH_SETTING_KEY)) } catch { return true }
}
const subscribe = (listener: () => void) => {
  listeners.add(listener)
  window.addEventListener('storage', listener)
  return () => { listeners.delete(listener); window.removeEventListener('storage', listener) }
}

export function LaunchSettings() {
  const on = useSyncExternalStore(subscribe, read, () => true)
  const change = (value: boolean) => {
    try { window.localStorage.setItem(LAUNCH_SETTING_KEY, value ? 'on' : 'off') } catch { /* the switch stays as it was */ }
    listeners.forEach((notify) => notify())
  }
  return (
    <div className="settings-form settings-form-wide">
      <div className="settings-section">
        <div className="settings-section-head">
          <h3 className="settings-section-title">Opening the app</h3>
          <p className="settings-section-lead">
            When you open Show Tracker from your home screen while a show you’re going to is on, from the doors until an hour after the last set, it opens on the concert instead of Home.
          </p>
        </div>
        <div className="settings-group">
          <div className="settings-item">
            <span className="settings-item-icon" data-tone={on ? 'success' : undefined} aria-hidden="true"><MicVocal /></span>
            <div className="settings-item-text">
              <p className="settings-item-title" id="launch-to-concert-label">Open to the concert</p>
              <p className="settings-item-body" role="status">
                {on ? 'On. Only on this device, and only when you’re going.' : 'Off. Show Tracker always opens on Home on this device.'}
              </p>
            </div>
            <Switch checked={on} onCheckedChange={change} aria-labelledby="launch-to-concert-label" />
          </div>
        </div>
      </div>
    </div>
  )
}
