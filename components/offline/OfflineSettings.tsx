'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { CloudOff, CloudDownload, RefreshCw, Trash2 } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { ConfirmDialog } from '@/components/ui/confirm-dialog'
import { Switch } from '@/components/ui/form'
import { Skeleton } from '@/components/ui/skeleton'
import { useBrowserOnline } from '@/lib/offline/connectivity'
import { OFFLINE_MAX_AGE_DAYS, OFFLINE_WINDOW_DAYS, savedAtText } from '@/lib/offline/snapshot'
import {
  OFFLINE_CHANNEL, readOfflineCopy, readOfflinePaused, readSyncState, setOfflinePaused, type SyncState,
} from '@/lib/offline/store'
import { syncOfflineCopy, type SyncOutcome } from '@/lib/offline/sync'

// Settings → Offline (FT-0275). What this device keeps for use without a connection, when it was last updated, and the two
// things a member may want to do with it: update it now, or remove it (and stop saving on this device). Saving is automatic;
// there is nothing to download show by show. Everything here is about this device only: nothing is stored on the server.

type Status =
  | { kind: 'loading' }
  | { kind: 'unsupported' }
  | { kind: 'ready'; paused: boolean; shows: number; festivals: number; incomplete: number; syncedAt: string | null; sync: SyncState; usage: number | null; persisted: boolean | null }

const OUTCOME_TEXT: Partial<Record<SyncOutcome, string>> = {
  saved: 'Your saved shows are up to date.',
  unchanged: 'Your saved shows are up to date.',
  offline: 'Couldn’t update: no connection. Your saved shows are still here.',
  failed: 'Couldn’t update right now. Your saved shows are still here.',
  'storage-full': 'This device is out of space, so the update wasn’t saved. Your earlier copy is still here.',
  unavailable: 'This browser doesn’t allow saving for offline use.',
}

function megabytes(bytes: number) {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

async function readStatus(): Promise<Status> {
  if (typeof indexedDB === 'undefined') return { kind: 'unsupported' }
  const [copy, sync, paused] = await Promise.all([readOfflineCopy(), readSyncState(), readOfflinePaused()])
  if (copy.status === 'unavailable') return { kind: 'unsupported' }
  const snapshot = copy.status === 'ok' ? copy.record.snapshot : null
  let usage: number | null = null
  let persisted: boolean | null = null
  try {
    // The whole site's use on this device (the app's files, posters and the saved copy), as the browser estimates it.
    const estimate = await navigator.storage?.estimate?.()
    usage = typeof estimate?.usage === 'number' ? estimate.usage : null
    persisted = navigator.storage?.persisted ? await navigator.storage.persisted() : null
  } catch {
    // Not offered by this browser: the line is left out.
  }
  return {
    kind: 'ready', paused, usage, persisted, sync,
    shows: snapshot?.shows.length ?? 0,
    festivals: snapshot?.festivals.length ?? 0,
    incomplete: snapshot?.incomplete.length ?? 0,
    syncedAt: copy.status === 'ok' ? copy.record.syncedAt : null,
  }
}

export function OfflineSettings() {
  const online = useBrowserOnline()
  const [status, setStatus] = useState<Status>({ kind: 'loading' })
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<string | null>(null)
  const [confirm, setConfirm] = useState(false)
  const removed = useRef(false)

  const load = useCallback(() => { void readStatus().then(setStatus) }, [])

  useEffect(() => {
    queueMicrotask(load)
    let channel: BroadcastChannel | null = null
    try {
      channel = new BroadcastChannel(OFFLINE_CHANNEL)
      channel.onmessage = load
    } catch {
      // Older browsers: the panel shows what it read when it opened.
    }
    return () => channel?.close()
  }, [load])

  const update = async () => {
    setBusy(true)
    setMessage(null)
    const outcome = await syncOfflineCopy({ force: true })
    setMessage(outcome === 'skipped' ? 'Another window is updating your saved shows.' : OUTCOME_TEXT[outcome] ?? null)
    setBusy(false)
    load()
  }

  const remove = async () => {
    setBusy(true)
    await setOfflinePaused(true)
    removed.current = true
    setBusy(false)
    setConfirm(false)
    setMessage('Removed from this device. Saving is off until you turn it on again.')
    load()
  }

  const resume = async (on: boolean) => {
    setBusy(true)
    setMessage(null)
    await setOfflinePaused(!on)
    if (on) {
      const outcome = await syncOfflineCopy({ force: true })
      setMessage(OUTCOME_TEXT[outcome] ?? null)
    } else {
      setMessage('Saving is off. What was saved on this device has been removed.')
    }
    setBusy(false)
    load()
  }

  if (status.kind === 'loading') {
    return (
      <div className="grid gap-3">
        <p className="privacy-group-lead" role="status">Checking what this device has saved…</p>
        <Skeleton aria-hidden="true" className="h-[21rem] rounded-card" />
      </div>
    )
  }
  if (status.kind === 'unsupported') {
    return (
      <p className="privacy-group-lead" role="status">
        This browser doesn’t allow saving for offline use (private browsing, or storage turned off), so Show Tracker needs a connection here.
      </p>
    )
  }

  const saved = status.shows > 0 || status.festivals > 0
  const on = !status.paused
  const lastUpdated = status.syncedAt ? `Last updated ${savedAtText(status.syncedAt)}` : null

  return (
    <div className="settings-form settings-form-wide">
      <div className="settings-section">
        <div className="settings-section-head">
          <h3 className="settings-section-title">Your shows without a connection</h3>
          <p className="settings-section-lead">
            While you’re online, this device saves your Going, Maybe and Not going shows for the next {OFFLINE_WINDOW_DAYS} days, with their
            set times, your plans and your checklist. Open Show Tracker with no signal and they’re still there, to read.
          </p>
        </div>

        <div className="settings-group">
          <div className="settings-item">
            <span className="settings-item-icon" data-tone={on && saved ? 'success' : undefined} aria-hidden="true">
              {on ? <CloudDownload /> : <CloudOff />}
            </span>
            <div className="settings-item-text">
              <p className="settings-item-title" id="offline-saving-label">Save content on this device</p>
              <p className="settings-item-body" role="status">
                {!on && 'Off. Shows, recently opened pages and pictures are not kept for offline use or faster reopening.'}
                {on && saved && `${status.shows} ${status.shows === 1 ? 'show' : 'shows'}${status.festivals ? ` and ${status.festivals} ${status.festivals === 1 ? 'festival' : 'festivals'}` : ''} saved. ${lastUpdated}.`}
                {on && !saved && (status.syncedAt ? `Nothing coming up to save. ${lastUpdated}.` : 'Nothing saved yet. It’s saved the next time Show Tracker updates while you’re online.')}
              </p>
              {on && <p className="settings-item-body">Also keeps pages and pictures you opened recently, so they show at once.</p>}
            </div>
            <Switch id="offline-saving" checked={on} aria-disabled={busy || undefined} onCheckedChange={(value) => { if (!busy) void resume(value) }} aria-labelledby="offline-saving-label" />
          </div>

          {on && status.incomplete > 0 && (
            <p className="settings-item-body settings-block" role="status">Some festival information hasn’t been saved yet. Update now to try again.</p>
          )}

          {on && (
            <div className="calendar-actions settings-block">
              <Button type="button" variant="outline" loading={busy} disabled={!online} onClick={() => void update()}>
                {!busy && <RefreshCw aria-hidden="true" />}{busy ? 'Updating…' : 'Update now'}
              </Button>
              {saved && (
                <Button type="button" variant="outline" disabled={busy} onClick={() => setConfirm(true)}>
                  <Trash2 aria-hidden="true" />Remove from this device
                </Button>
              )}
              {!online && <p className="settings-item-body">Connect to the internet to update.</p>}
            </div>
          )}
          {message && <p className="settings-item-body settings-block" role="status">{message}</p>}
        </div>

        {status.usage !== null && (
          <p className="settings-item-body">
            Show Tracker uses about {megabytes(status.usage)} on this device, including the app itself and saved posters.
            {status.persisted === true && <> <Badge variant="neutral">Kept by the browser</Badge></>}
          </p>
        )}

        <details className="calendar-help settings-more">
          <summary>What works offline, and for how long</summary>
          <div className="calendar-help-body">
            <ul>
              <li>Works offline: your upcoming shows, Concert Day and Festival Mode with every day and stage, set times, what’s on now and next, your saved plans, your checklist, ticket status and venue details.</li>
              <li>Offline, everything is read-only. RSVPs, plans, checklists and other changes need a connection, and nothing is held back to send later.</li>
              <li>Maps, directions, ticket apps and music links open other services, which need a connection.</li>
              <li>Everything saved is removed when you sign out or another account signs in on this device.</li>
              <li>Saved shows are also removed after {OFFLINE_MAX_AGE_DAYS} days without an update.</li>
              <li>Recently opened pages and pictures are kept for up to 7 or 30 days after you last opened them, depending on the content: 7 days for show pages and Music, 30 days for other saved pages and for pictures. What has expired is cleared while you use Show Tracker.</li>
              <li>Your phone or browser can clear saved data when it runs low on space. Install Show Tracker on your Home Screen and open it before you leave, so the latest is saved.</li>
              <li>On a shared device, sign out when you’re done, or turn saving off here.</li>
            </ul>
          </div>
        </details>
      </div>

      <ConfirmDialog open={confirm} onOpenChange={(open) => { if (!open) setConfirm(false) }}
        title="Remove what’s saved on this device?"
        description="Your shows stay in your account. The saved shows, pages and pictures go from this device, and it saves nothing more until you turn saving on again."
        confirmLabel="Remove" loadingLabel="Removing…" tone="default" loading={busy} onConfirm={() => void remove()}
        onCloseAutoFocus={(event) => {
          // Removed: the button that asked is gone, so the keyboard goes to the switch that turns saving on again.
          if (!removed.current) return
          removed.current = false
          event.preventDefault()
          document.getElementById('offline-saving')?.focus()
        }} />
    </div>
  )
}
