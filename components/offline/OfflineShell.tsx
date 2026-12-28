'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import Link from '@/components/PressLink'
import { usePathname } from 'next/navigation'
import { CloudOff, HardDriveDownload, SearchX } from 'lucide-react'
import { ConcertDay } from '@/components/companion/ConcertDay'
import { FestivalMode } from '@/components/companion/FestivalMode'
import { useNow } from '@/components/companion/useCompanionNav'
import { OfflineHome } from '@/components/offline/OfflineHome'
import { Alert } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { StatePanel } from '@/components/ui/state-panel'
import { draftsAtRisk } from '@/lib/journal/drafts'
import { useConfirmedConnectivity, type Connectivity } from '@/lib/offline/connectivity'
import { OfflineModeProvider, READ_ONLY_MESSAGE } from '@/lib/offline/mode'
import { mayReopenByItself, serverAnsweredMember, watchUse } from '@/lib/offline/reopen'
import { pruneFinished, resolveOfflineRoute, savedAtText, type OfflineRecord, type OfflineSnapshot } from '@/lib/offline/snapshot'
import { OFFLINE_CHANNEL, readOfflineCopy, writeSyncState, type ReadResult } from '@/lib/offline/store'
import { OFFLINE_SHELL_ID, syncOfflineCopy } from '@/lib/offline/sync'
import './offline.css'

/*
 * The offline page (FT-0275). public/sw.js stores this page, which holds no member data, with the scripts it needs, and
 * answers any page request with it when the network fails or does not answer in time. It then draws the address that was
 * asked for from the device's saved copy: Home, Shows and Today show the saved list; a show and its Concert Day, a festival
 * and its Festival Mode open from the copy, with the same components as online, read-only; anything else says it needs a
 * connection. Moving between saved pages changes the address without loading anything (the Next.js router keeps this page
 * for addresses written with history.pushState), so Back and Forward work offline.
 *
 * Read-only, enforced twice: the pages are drawn in offline mode (no control that changes anything), and while this page is
 * open every request that is not a GET is refused in the browser before it leaves, so nothing can be sent, queued or retried.
 */

export function OfflineShell() {
  const pathname = usePathname()
  const now = useNow()
  const connectivity = useConfirmedConnectivity()
  const [copy, setCopy] = useState<ReadResult | null>(null)
  const [refreshing, setRefreshing] = useState(false)

  const load = useCallback(async () => { setCopy(await readOfflineCopy()) }, [])

  useEffect(() => {
    queueMicrotask(() => void load())
    let channel: BroadcastChannel | null = null
    try {
      channel = new BroadcastChannel(OFFLINE_CHANNEL)
      channel.onmessage = () => void load()
    } catch {
      // Without BroadcastChannel the page shows what it read when it opened.
    }
    return () => channel?.close()
  }, [load])

  useReadOnlyGuards()
  useOfflineLinks(connectivity, copy?.status === 'ok' ? copy.record.snapshot : null)

  // Whether the member has begun to use this page; goes up when they come back to it after a while, which opens it anew.
  const use = useRef<ReturnType<typeof watchUse> | null>(null)
  const [openings, setOpenings] = useState(0)
  useEffect(() => {
    use.current = watchUse(document, () => setOpenings((count) => count + 1))
    return () => use.current?.stop()
  }, [])

  // Back online: refresh the copy in place (one request). When the server answered this member, the full application opens by itself,
  // unless they are using the saved page: it is never reloaded under them, and the button stays.
  // Offline here: noted, so the next time the full application opens with a connection it refreshes at once instead of
  // waiting out the usual interval.
  useEffect(() => {
    if (connectivity === 'offline') void writeSyncState({ lastOutcome: 'offline', lastAttemptAt: null })
  }, [connectivity])

  useEffect(() => {
    if (connectivity !== 'online') return
    let cancelled = false
    queueMicrotask(() => {
      if (cancelled) return
      setRefreshing(true)
      void syncOfflineCopy({ force: true }).then((outcome) => {
        if (cancelled || !serverAnsweredMember(outcome) || use.current?.inUse()) return
        if (mayReopenByItself(() => window.sessionStorage, window.location.pathname, Date.now())) void openFullApp()
      }).finally(() => {
        if (cancelled) return
        setRefreshing(false)
        void load()
      })
    })
    return () => { cancelled = true }
  }, [connectivity, openings, load])

  const record = copy?.status === 'ok' ? copy.record : null
  useSavedAppearance(record)

  // Nothing saved can be shown for this address: with a confirmed connection the full application opens it, without a tap.
  const route = record ? resolveOfflineRoute(pathname, pruneFinished(record.snapshot, now)) : null
  const nothingToShow = !!copy && (!route || (route.kind !== 'home' && route.kind !== 'show' && route.kind !== 'festival'))
  useEffect(() => {
    if (connectivity === 'online' && nothingToShow && mayReopenByItself(() => window.sessionStorage, pathname, Date.now())) void openFullApp()
  }, [connectivity, nothingToShow, pathname])

  const unfinished = useUnfinishedCards(pathname)

  let content: React.ReactNode
  if (!copy) {
    content = (
      <main id="main-content" tabIndex={-1} className="show-page companion-page" aria-label="Loading saved shows">
        <Skeleton className="h-64 w-full rounded-card" />
      </main>
    )
  } else if (!record || !route) {
    content = <NoCopy status={copy.status} connectivity={connectivity} unfinished={unfinished} />
  } else {
    if (route.kind === 'home') content = <OfflineHome snapshot={pruneFinished(record.snapshot, now)} now={now} />
    else if (route.kind === 'show') content = <ConcertDay key={`${route.entry.show.id}:${record.syncedAt}`} showId={route.entry.show.id} saved={route.entry} />
    else if (route.kind === 'festival') {
      content = <FestivalMode key={`${route.entry.festival.id}:${route.dayId ?? ''}:${record.syncedAt}`} seriesId={route.entry.festival.id} saved={route.entry} initialDay={route.dayId ?? null} />
    } else {
      content = (
        <Message icon={route.kind === 'online-only' ? CloudOff : SearchX}
          title={route.kind === 'unsaved-show' ? 'This show isn’t available offline' : route.kind === 'unsaved-festival' ? 'This festival isn’t available offline' : 'This page needs a connection'}
          description={route.kind === 'online-only' && unfinished ? unfinished : route.kind === 'online-only'
            ? 'Your saved shows, Concert Day and Festival Mode work offline. Everything else opens when you’re back online.'
            : 'Connect to load it. Shows and festivals you answered Going, Maybe or Not going for in the coming weeks are saved automatically.'} />
      )
    }
  }

  return (
    <div id={OFFLINE_SHELL_ID} className="offline-shell">
      <OfflineModeProvider value={record ? { savedAt: record.syncedAt } : null}>
        {record && <StatusLine record={record} connectivity={connectivity} refreshing={refreshing} now={now} />}
        {content}
      </OfflineModeProvider>
    </div>
  )
}

/** On an address of the Journal, which opens with a connection only: that the cards begun on this device are still here. */
function useUnfinishedCards(pathname: string): string | null {
  const [cards, setCards] = useState(0)
  const journal = /^\/profile\/journal(\/|$)/.test(pathname)
  useEffect(() => {
    if (!journal) return
    let left = false
    void draftsAtRisk().then((found) => { if (!left) setCards(found.cards) })
    return () => { left = true }
  }, [journal])
  if (!journal || cards === 0) return null
  return `Your Journal opens when you’re back online. Your ${cards === 1 ? 'unfinished card is' : `${cards} unfinished cards are`} kept on this device, with all photos.`
}

function StatusLine({ record, connectivity, refreshing, now }: { record: OfflineRecord; connectivity: Connectivity; refreshing: boolean; now: Date }) {
  const updated = `Last updated ${savedAtText(record.syncedAt, now)}`
  const incomplete = record.snapshot.incomplete.length > 0
  const online = connectivity === 'online'
  return (
    <div className="offline-status">
      <div className="offline-status-line" data-state={online ? 'online' : 'offline'}>
        <p role="status" className="offline-status-text">
          <span className="offline-status-dot" aria-hidden="true" />
          <span className="font-semibold">
            {online ? (refreshing ? 'Back online · updating' : 'Back online') : connectivity === 'checking' ? 'Showing saved information' : 'Offline'}
          </span>
          <span className="offline-status-sync"> · {updated}</span>
        </p>
        {online && <Button type="button" size="sm" variant="outline" onClick={() => void openFullApp()}>Open full app</Button>}
      </div>
      {!online && <p className="offline-status-note">{READ_ONLY_MESSAGE}</p>}
      {incomplete && <Alert tone="warning" className="mt-2">Some festival information hasn’t been saved yet. It’s saved the next time you’re online.</Alert>}
    </div>
  )
}

function Message({ icon, title, description, children }: { icon: typeof CloudOff; title: string; description: string; children?: React.ReactNode }) {
  return (
    <main id="main-content" tabIndex={-1} className="show-page companion-page">
      <StatePanel icon={icon} title={title} titleAs="h1" description={description} className="mt-4">
        {children ?? (
          <Button asChild variant="outline"><Link href="/shows" prefetch={false}>Saved shows</Link></Button>
        )}
      </StatePanel>
    </main>
  )
}

function NoCopy({ status, connectivity, unfinished }: { status: ReadResult['status']; connectivity: Connectivity; unfinished: string | null }) {
  const online = connectivity === 'online'
  const description = unfinished ?? (status === 'unavailable'
    ? 'This browser isn’t letting Show Tracker save information on this device (private browsing or blocked storage), so nothing can be shown offline.'
    : status === 'expired'
      ? 'The shows saved on this device were more than a month old and have been removed. Open Show Tracker while you’re online to save your upcoming shows again.'
      : 'Nothing is saved on this device yet. Open Show Tracker while you’re online and your upcoming shows are saved automatically.')
  return (
    <Message icon={HardDriveDownload} title={online ? 'You’re back online' : 'You’re offline'} description={description}>
      {online && <Button type="button" onClick={() => void openFullApp()}>Open Show Tracker</Button>}
    </Message>
  )
}

/** Loads this address from the server again (the offline page's own address opens Home). */
/** Leaves the offline page for the real one, telling the worker to wait for the network this time (not its timeout). */
async function openFullApp() {
  const { pathname, search, hash } = window.location
  const worker = navigator.serviceWorker?.controller
  if (worker) {
    await new Promise<void>((resolve) => {
      const channel = new MessageChannel()
      const timer = setTimeout(resolve, 500)
      channel.port1.onmessage = () => { clearTimeout(timer); resolve() }
      try { worker.postMessage({ type: 'wait-for-network' }, [channel.port2]) } catch { resolve() }
    })
  }
  window.location.assign(pathname === '/offline' ? '/' : pathname + search + hash)
}

/** Applies the theme the member had online (the offline page itself is the same for everyone). */
function useSavedAppearance(record: OfflineRecord | null) {
  const theme = record?.appearance?.theme
  const mode = record?.appearance?.mode
  useEffect(() => {
    const root = document.documentElement
    if (theme) root.dataset.colorTheme = theme
    if (mode) root.dataset.appearance = mode
  }, [theme, mode])
}

/**
 * While the offline page is open, nothing that changes data can leave the browser: every non-GET request to this site and
 * every API read other than the copy itself is refused at once (no waiting on a network that is not there), and forms do not
 * submit. This sits under the read-only pages as a second line, so a control that missed offline mode still cannot write.
 */
function useReadOnlyGuards() {
  useEffect(() => {
    const original = window.fetch
    const guarded: typeof fetch = (input, init) => {
      const request = input instanceof Request ? input : null
      const method = (init?.method ?? request?.method ?? 'GET').toUpperCase()
      const url = new URL(request?.url ?? (input instanceof URL ? input.href : String(input)), window.location.href)
      if (url.origin === window.location.origin) {
        if (method !== 'GET' && method !== 'HEAD') return Promise.reject(new TypeError(READ_ONLY_MESSAGE))
        if (url.pathname.startsWith('/api/') && url.pathname !== '/api/offline/snapshot') return Promise.reject(new TypeError('Not available offline'))
      }
      return original(input, init)
    }
    window.fetch = guarded
    const blockSubmit = (event: SubmitEvent) => { event.preventDefault(); event.stopPropagation() }
    window.addEventListener('submit', blockSubmit, true)
    return () => {
      if (window.fetch === guarded) window.fetch = original
      window.removeEventListener('submit', blockSubmit, true)
    }
  }, [])
}

/**
 * Links on the offline page: a saved page opens in place (pushState, which the router keeps on this page); any other address
 * of this site is loaded normally when the connection is confirmed, and otherwise shown as "needs a connection" in place,
 * instead of a long wait for a page that cannot arrive. Runs before the links' own handlers.
 */
function useOfflineLinks(connectivity: Connectivity, snapshot: OfflineSnapshot | null) {
  useEffect(() => {
    const click = (event: MouseEvent) => {
      if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
      const anchor = (event.target as Element | null)?.closest?.('a[href]') as HTMLAnchorElement | null
      if (!anchor || (anchor.target && anchor.target !== '_self') || anchor.hasAttribute('download')) return
      const url = new URL(anchor.href, window.location.href)
      if (url.origin !== window.location.origin) return
      if (url.hash && url.pathname === window.location.pathname) return
      event.preventDefault()
      event.stopPropagation()
      // Online, only what the saved copy can draw stays here; anything else (an unsaved show, a tour, a new show) loads.
      const saved = ['home', 'show', 'festival'].includes(resolveOfflineRoute(url.pathname, snapshot).kind)
      if (connectivity === 'online' && !saved) { window.location.assign(url.href); return }
      window.history.pushState(null, '', url.pathname + url.search + url.hash)
      window.scrollTo({ top: 0 })
    }
    window.addEventListener('click', click, true)
    return () => window.removeEventListener('click', click, true)
  }, [connectivity, snapshot])
}
