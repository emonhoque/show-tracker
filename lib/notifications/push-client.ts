'use client'

import { installEnvironment } from '@/lib/install/client'
import { pushState, type PushFacts, type PushState } from '@/lib/notifications/push-support'

/*
 * The browser's side of Web Push (FT-0227). Nothing here runs until the member presses a button: subscribing asks the
 * browser for permission, which must come from a tap (iOS requires it), and an unprompted call is never made. The
 * subscription belongs to the device and the signed-in member: `forgetThisDevice` removes it from the server and the
 * browser, and runs when the member signs out so the next person on a shared device is never sent the previous member's
 * notifications.
 */

const REGISTRATION_WAIT_MS = 4000

/** The page's service worker registration, or null (development builds retire it, so there is no push there). */
async function registration(): Promise<ServiceWorkerRegistration | null> {
  if (!('serviceWorker' in navigator)) return null
  const existing = await navigator.serviceWorker.getRegistration('/')
  if (!existing) return null
  if (existing.active) return existing
  return Promise.race([navigator.serviceWorker.ready, new Promise<null>((resolve) => setTimeout(() => resolve(null), REGISTRATION_WAIT_MS))])
}

const hasApis = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window

export async function currentSubscription(): Promise<PushSubscription | null> {
  if (!hasApis()) return null
  try { return (await (await registration())?.pushManager.getSubscription()) ?? null } catch { return null }
}

/** SHA-256 of an endpoint in hex: the same value the database keeps (push_subscriptions.endpoint_digest), so a device can recognise its own row. */
export async function endpointDigest(endpoint: string): Promise<string> {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(endpoint))
  return [...new Uint8Array(bytes)].map((byte) => byte.toString(16).padStart(2, '0')).join('')
}

export async function readPushState(configured: boolean): Promise<{ state: PushState; digest: string | null }> {
  const environment = installEnvironment()
  const subscription = await currentSubscription()
  const facts: PushFacts = {
    configured, hasApis: hasApis() && (await registration()) !== null, ios: environment.platform === 'ios',
    installedMode: environment.installedMode,
    permission: 'Notification' in window ? Notification.permission : 'unsupported',
    subscribed: subscription !== null,
  }
  return { state: pushState(facts), digest: subscription ? await endpointDigest(subscription.endpoint) : null }
}

const toKey = (base64url: string) => {
  const padded = base64url.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(base64url.length / 4) * 4, '=')
  return Uint8Array.from(atob(padded), (char) => char.charCodeAt(0))
}

export type EnableResult = { ok: true } | { ok: false; reason: 'denied' | 'unsupported' | 'failed'; message?: string }

/** Asks permission, subscribes this browser and registers it for the signed-in member. Call from a tap. */
export async function enablePush(publicKey: string, label: string): Promise<EnableResult> {
  if (!hasApis()) return { ok: false, reason: 'unsupported' }
  const worker = await registration()
  if (!worker) return { ok: false, reason: 'unsupported' }
  const permission = await Notification.requestPermission()
  if (permission !== 'granted') return { ok: false, reason: permission === 'denied' ? 'denied' : 'failed' }
  let subscription: PushSubscription | null = null
  try {
    subscription = (await worker.pushManager.getSubscription()) ?? await worker.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: toKey(publicKey) })
    const json = subscription.toJSON()
    const response = await fetch('/api/notifications/push', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ endpoint: json.endpoint, keys: json.keys, label }),
    })
    if (!response.ok) {
      const body = await response.json().catch(() => ({})) as { error?: string }
      await subscription.unsubscribe().catch(() => {})
      return { ok: false, reason: 'failed', message: body.error }
    }
    return { ok: true }
  } catch {
    await subscription?.unsubscribe().catch(() => {})
    return { ok: false, reason: 'failed' }
  }
}

/** Removes this device's subscription from the server and the browser. Best effort; never throws. */
export async function forgetThisDevice(timeoutMs = 3000): Promise<void> {
  try {
    const subscription = await currentSubscription()
    if (!subscription) return
    const digest = await endpointDigest(subscription.endpoint)
    await fetch('/api/notifications/push', {
      method: 'DELETE', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ digest }),
      keepalive: true, signal: AbortSignal.timeout(timeoutMs),
    }).catch(() => {})
    await subscription.unsubscribe().catch(() => {})
  } catch {
    // Signing out must never wait on, or fail because of, a notification device.
  }
}

/** A short device label for the list ("iPhone, installed app", "Chrome on Windows"). */
export function deviceLabel(): string {
  const ua = navigator.userAgent
  const browser = /Edg\//.test(ua) ? 'Edge' : /OPR\//.test(ua) ? 'Opera' : /Firefox\//.test(ua) ? 'Firefox' : /Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : 'Browser'
  const system = /iPhone/.test(ua) ? 'iPhone' : /iPad/.test(ua) ? 'iPad' : /Android/.test(ua) ? 'Android' : /Windows/.test(ua) ? 'Windows' : /Mac OS X/.test(ua) ? 'Mac' : /Linux/.test(ua) ? 'Linux' : ''
  return `${browser}${system ? ` on ${system}` : ''}${installEnvironment().installedMode ? ', installed app' : ''}`.slice(0, 80)
}
