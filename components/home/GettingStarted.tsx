'use client'

import { useEffect, useState, useSyncExternalStore } from 'react'
import Link from '@/components/PressLink'
import { Check, ChevronRight } from 'lucide-react'
import { SeenOnScreen } from '@/components/install/HomeInstallInvitation'
import { useIntroductionStatus } from '@/components/introduction/IntroductionStatus'
import { Button } from '@/components/ui/button'
import type { StartItem } from '@/lib/account-checklist'
import { BRAND_ICONS } from '@/lib/brand/assets'
import { isModalBusy } from '@/lib/modal-busy'
import { appOfferOpen, notificationsUndecided, recordAppOffer } from '@/lib/notifications/app-offer'
import { deviceLabel, enablePush, readPushState } from '@/lib/notifications/push-client'
import { PUSH_COPY } from '@/lib/notifications/push-support'
import { useCloseChecklist } from './use-close-checklist'
import './getting-started.css'

const NOTIFICATION_SETTINGS = '/profile/settings/notifications'

/** Permission changes only by an answer given on this page, which re-renders it. */
const never = () => () => {}

/**
 * A new member's start on Home (FT-0380): a short list that ticks itself off, closed for good with Hide or gone once everything is done,
 * and the installed app's one offer of notifications above it. Nothing here asks the server for anything until that offer is due.
 */
export function GettingStarted({ items }: { items: StartItem[] }) {
  const undecided = useSyncExternalStore(never, notificationsUndecided, () => false)
  const [, answered] = useState(0)
  return (
    <>
      <NotificationOffer listed={items.length > 0} onAnswer={() => answered((count) => count + 1)} />
      <StartList items={items} notifications={undecided} />
    </>
  )
}

export function StartList({ items, notifications }: { items: StartItem[]; notifications: boolean }) {
  const { closed, busy, error, close } = useCloseChecklist()
  if (closed || items.length === 0) return null
  const all: { id: string; label: string; href: string; done: boolean; optional?: true }[] = notifications ? [...items, { id: 'notifications', label: 'Turn on notifications', href: NOTIFICATION_SETTINGS, done: false }] : items
  if (all.every((item) => item.done || item.optional)) return null
  return (
    <section className="home-start" aria-labelledby="home-start-title">
      <div className="home-start-head">
        <h2 id="home-start-title">Getting started</h2>
        <Button type="button" variant="ghost" size="sm" disabled={busy} onClick={() => void close()}>{busy ? 'Hiding…' : 'Hide'}<span className="sr-only"> Getting started</span></Button>
      </div>
      <ul>
        {all.map((item) => (
          <li key={item.id}>
            {item.done
              ? <p className="home-start-item is-done"><span className="home-start-mark"><Check aria-hidden="true" /></span><span><span className="sr-only">Done: </span>{item.label}</span></p>
              : <Link href={item.href} prefetch={false} className="home-start-item"><span className="home-start-mark" /><span>{item.label}</span><ChevronRight aria-hidden="true" /></Link>}
          </li>
        ))}
      </ul>
      {error && <p role="alert" className="home-start-error">{error}</p>}
    </section>
  )
}

/** Decided once per page lifetime, so leaving Home and coming back neither repeats nor drops it before it is answered. */
let offer: 'undecided' | 'closed' | { publicKey: string } = 'undecided'

/** Tests only. */
export function resetNotificationOfferForTests() { offer = 'undecided' }

/**
 * Once, in the installed app, while notifications are undecided on this device. Never in the page lifetime of the welcome, which offers
 * them itself, and never over an open dialog. The permission request comes from the button, as iOS requires.
 */
function NotificationOffer({ listed, onAnswer }: { listed: boolean; onAnswer: () => void }) {
  const introduction = useIntroductionStatus()
  const [publicKey, setPublicKey] = useState(typeof offer === 'object' ? offer.publicKey : null)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')

  useEffect(() => {
    if (offer !== 'undecided' || introduction !== 'consumed' || !appOfferOpen() || isModalBusy()) return
    let active = true
    void (async () => {
      try {
        const response = await fetch('/api/notifications/push', { cache: 'no-store' })
        const info = response.ok ? await response.json() as { configured: boolean; publicKey: string | null } : null
        if (!active || !info?.publicKey || (await readPushState(info.configured)).state !== 'ready') return
        if (!active) return
        offer = { publicKey: info.publicKey }
        setPublicKey(info.publicKey)
      } catch { /* offered on a later visit */ }
    })()
    return () => { active = false }
  }, [introduction])

  if (!publicKey) return null

  const close = () => {
    offer = 'closed'
    recordAppOffer()
    const main = document.getElementById('main-content')
    setPublicKey(null)
    onAnswer()
    main?.focus({ preventScroll: true })
  }
  const turnOn = async () => {
    setBusy(true)
    setMessage('')
    const result = await enablePush(publicKey, deviceLabel())
    setBusy(false)
    if (result.ok) { close(); return }
    setMessage(result.reason === 'denied' ? PUSH_COPY.denied.detail : (result.message ?? 'Notifications could not be turned on for this device.'))
  }

  const iphone = /iPhone/.test(navigator.userAgent)
  return (
    <SeenOnScreen onSeen={recordAppOffer}>
      <section className="home-offer" aria-labelledby="home-offer-title">
        <div className="home-offer-head">
          {/* eslint-disable-next-line @next/next/no-img-element -- a fixed 48 px brand file, precached by the service worker */}
          <img src={BRAND_ICONS.any192} alt="" width={48} height={48} />
          <div>
            <h2 id="home-offer-title">You’re in the app</h2>
            <p>{iphone ? 'Notifications work here on iPhone.' : 'Notifications can reach you here.'} Get a reminder before each show you’re Going to, and word when its time or venue changes.</p>
          </div>
        </div>
        <div className="home-offer-actions">
          <Button type="button" disabled={busy} onClick={() => void turnOn()}>Turn on notifications</Button>
          <Button type="button" variant="outline" onClick={close}>Not now</Button>
        </div>
        {message ? <p role="alert">{message}</p> : <p>{listed && 'Not now keeps it in Getting started. '}Settings → Notifications has every choice.</p>}
      </section>
    </SeenOnScreen>
  )
}
