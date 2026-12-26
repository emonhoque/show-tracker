'use client'

import { useState } from 'react'
import { RefreshCw } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { CopyButton } from '@/components/ui/copy-button'
import { Spinner } from '@/components/ui/spinner'
import { useIsClient } from '@/lib/hooks/browser-state'
import { installPlatform, isInstalledMode } from '@/lib/install/client'
import { formatDiagnostics, type DiagnosticInfo } from '@/lib/diagnostics'
import { savedAtText } from '@/lib/offline/snapshot'
import { readOfflineCopy, readOfflinePaused, readSyncState } from '@/lib/offline/store'
import { version } from '../../package.json'

// Settings → This app → About this app (FT-0338): the version, how the app is running, when this device last saved its shows for
// offline use, a manual update check and the diagnostics to copy. All of it is about this device; nothing is read from or sent to
// the server.

type Update = { kind: 'idle' } | { kind: 'checking' } | { kind: 'current' } | { kind: 'ready' } | { kind: 'unavailable' }
const UPDATE_WAIT_MS = 10_000

async function collect(): Promise<DiagnosticInfo> {
  const registration = 'serviceWorker' in navigator ? await navigator.serviceWorker.getRegistration('/').catch(() => undefined) : undefined
  const [copy, sync, paused, estimate] = await Promise.all([
    typeof indexedDB === 'undefined' ? null : readOfflineCopy().catch(() => null),
    typeof indexedDB === 'undefined' ? null : readSyncState().catch(() => null),
    typeof indexedDB === 'undefined' ? false : readOfflinePaused().catch(() => false),
    navigator.storage?.estimate?.().catch(() => undefined),
  ])
  const root = document.documentElement
  return {
    version,
    mode: isInstalledMode() ? 'installed app' : 'browser tab',
    platform: installPlatform(),
    online: navigator.onLine,
    serviceWorker: !('serviceWorker' in navigator) ? 'unsupported' : registration?.active ? 'active' : registration?.installing || registration?.waiting ? 'installing' : 'none',
    offline: {
      saving: !copy || copy.status === 'unavailable' ? 'unsupported' : paused ? 'paused' : 'on',
      shows: copy?.status === 'ok' ? copy.record.snapshot.shows.length : 0,
      lastSuccessAt: sync?.lastSuccessAt ?? null,
      lastOutcome: sync?.lastOutcome ?? null,
    },
    theme: root.dataset.colorTheme ?? null,
    appearance: root.dataset.appearance ?? null,
    timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    language: navigator.language,
    viewport: `${window.innerWidth}x${window.innerHeight}`,
    storageUsedMb: typeof estimate?.usage === 'number' ? Math.round(estimate.usage / 1024 / 1024) : null,
    generatedAt: new Date().toISOString(),
  }
}

/** Asks the browser for a newer service worker and waits briefly for it to take over. */
async function checkForUpdate(): Promise<Update['kind']> {
  if (!('serviceWorker' in navigator)) return 'unavailable'
  const registration = await navigator.serviceWorker.getRegistration('/')
  if (!registration) return 'unavailable'
  await registration.update()
  const incoming = registration.installing ?? registration.waiting
  if (!incoming) return 'current'
  if (incoming.state === 'activated') return 'ready'
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve('ready'), UPDATE_WAIT_MS)
    incoming.addEventListener('statechange', () => {
      if (incoming.state === 'activated' || incoming.state === 'redundant') { clearTimeout(timer); resolve(incoming.state === 'activated' ? 'ready' : 'current') }
    })
  })
}

const UPDATE_TEXT: Record<Update['kind'], string> = {
  idle: '', checking: 'Checking…', current: 'You’re on the latest version.', ready: 'A new version is ready.',
  unavailable: 'Updates are applied automatically in this browser; there is nothing to check here.',
}

export function AppInfoSettings() {
  const client = useIsClient()
  const [update, setUpdate] = useState<Update>({ kind: 'idle' })
  // Read once, when the panel is first drawn in the browser, and kept: the copy button then writes text that is already there, so
  // the clipboard is touched inside the tap itself (some browsers refuse it after an asynchronous wait).
  const [info, setInfo] = useState<DiagnosticInfo | null>(null)
  const [started, setStarted] = useState(false)
  if (client && !started) {
    setStarted(true)
    void collect().then(setInfo)
  }
  const last = !info ? '…' : info.offline.saving === 'paused' ? 'Offline saving is off on this device'
    : info.offline.lastSuccessAt ? savedAtText(info.offline.lastSuccessAt) : 'Not saved yet'

  const check = async () => {
    setUpdate({ kind: 'checking' })
    try { setUpdate({ kind: await checkForUpdate() }) } catch { setUpdate({ kind: 'unavailable' }) }
  }

  return (
    <section className="settings-item" aria-labelledby="settings-about-heading">
      <div className="settings-item-text">
        <h3 id="settings-about-heading" className="settings-item-title">About this app</h3>
        <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1 text-sm">
          <dt className="text-muted-foreground">Version</dt><dd>{version}</dd>
          <dt className="text-muted-foreground">Running as</dt><dd>{info ? (info.mode === 'installed app' ? 'Installed app' : 'Browser tab') : '…'}</dd>
          <dt className="text-muted-foreground">Last offline save</dt><dd>{last}</dd>
        </dl>
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <Button type="button" variant="outline" onClick={() => void check()} disabled={update.kind === 'checking'}>
            {update.kind === 'checking' ? <Spinner /> : <RefreshCw aria-hidden="true" />}Check for updates
          </Button>
          {update.kind === 'ready' && <Button type="button" onClick={() => window.location.reload()}>Reload to update</Button>}
          {info && <CopyButton what="Diagnostics" getText={() => formatDiagnostics({ ...info, online: navigator.onLine, generatedAt: new Date().toISOString() })} variant="outline">Copy diagnostics</CopyButton>}
        </div>
        <p role="status" className="mt-2 text-sm text-muted-foreground">{UPDATE_TEXT[update.kind]}</p>
        <p className="mt-1 text-xs text-muted-foreground">Diagnostics describe this device and app only: no name, email, account, saved show or address.</p>
      </div>
    </section>
  )
}
