'use client'

import { useCallback, useEffect, useState } from 'react'
import { OFFLINE_CHANNEL, readOfflineCopy, readOfflinePaused, readSyncState, setOfflinePaused, type SyncState } from '@/lib/offline/store'
import { syncOfflineCopy, type SyncOutcome } from '@/lib/offline/sync'

/*
 * What this device keeps for use without a connection (FT-0275) and the ways to change it, for its Settings page and its tile on the
 * Settings Board. Everything here is about this device only: nothing is stored on the server.
 */

export type OfflineSavingStatus =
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

async function readStatus(): Promise<OfflineSavingStatus> {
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

export function useOfflineSaving() {
  const [status, setStatus] = useState<OfflineSavingStatus>({ kind: 'loading' })
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<string | null>(null)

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
    setBusy(false)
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

  return { status, busy, message, update, remove, resume }
}
