import 'server-only'
import { serviceAnswered } from '@/lib/admin-alerts/services.server'
import type { PushMessage, PushResult, PushSender, PushTarget } from '@/lib/notifications/engine'
import { isAllowedPushEndpoint } from '@/lib/notifications/push-endpoint'
import { isDemoMode } from '@/lib/supabase/project-guard'

/*
 * The Web Push channel adapter (RFC 8030 push, RFC 8291 encryption, RFC 8292 VAPID), over the `web-push` library. It is
 * the only code that talks to a push service, it holds the one credential (the VAPID private key), and it is built only when
 * all three variables are present and well formed. With none, push is off everywhere: the Notification Center, preferences
 * and history work, and the Settings page says push is not available. The keys differ per environment (Preview and
 * Production each their own), because a device is bound to the public key it subscribed with.
 *
 *   VAPID_PUBLIC_KEY    the application server key, 65 bytes, base64url (not secret; also served to browsers)
 *   VAPID_PRIVATE_KEY   32 bytes, base64url. Secret.
 *   VAPID_SUBJECT       `mailto:` an address of the operator, or an https address: the push service's contact for abuse
 *
 * The payload is the title, body, link and tag the engine decided, as JSON; nothing else leaves the server.
 */

export interface VapidConfig { publicKey: string; privateKey: string; subject: string }

const KEY = /^[A-Za-z0-9_-]+$/

/** The configuration, or null when push is off: unset, partly set, malformed, or Demo Mode. Never throws. */
export function readVapidConfig(env: Record<string, string | undefined> = process.env): VapidConfig | null {
  const publicKey = env.VAPID_PUBLIC_KEY?.trim()
  const privateKey = env.VAPID_PRIVATE_KEY?.trim()
  const subject = env.VAPID_SUBJECT?.trim()
  if (!publicKey || !privateKey || !subject) return null
  if (!KEY.test(publicKey) || publicKey.length !== 87 || !KEY.test(privateKey) || privateKey.length !== 43) return null
  if (!/^(mailto:[^\s@]+@[^\s@]+|https:\/\/[^\s]+)$/.test(subject)) return null
  if (isDemoMode()) return null
  return { publicKey, privateKey, subject }
}

const RETRY_STATUS = new Set([408, 425, 429, 500, 502, 503, 504])

export function createWebPushSender(config: VapidConfig): PushSender {
  return {
    async send(target: PushTarget, message: PushMessage): Promise<PushResult> {
      if (!isAllowedPushEndpoint(target.endpoint)) return { status: 'gone' }
      const { default: webpush } = await import('web-push')
      const payload = JSON.stringify({ v: 1, title: message.title, body: message.body, url: message.url, tag: message.tag })
      try {
        await webpush.sendNotification({ endpoint: target.endpoint, keys: { p256dh: target.p256dh, auth: target.auth } }, payload, {
          vapidDetails: { subject: config.subject, publicKey: config.publicKey, privateKey: config.privateKey },
          TTL: message.ttl,
          urgency: message.urgent ? 'high' : 'normal',
          topic: message.tag.slice(0, 32),
          timeout: 10_000,
        })
        serviceAnswered('web_push', 'works')
        return { status: 'sent' }
      } catch (error) {
        const failure = error as { statusCode?: number; headers?: Record<string, string> }
        const status = failure.statusCode
        // A device that is gone, or a message that one push service does not take, is no failure of the channel.
        if (status === undefined || status === 401 || status === 403 || RETRY_STATUS.has(status)) {
          serviceAnswered('web_push', status === 401 || status === 403 ? 'credentials' : status === 429 ? 'rate_limited' : status === undefined || status >= 500 ? 'unavailable' : 'timeout')
        }
        if (status === 404 || status === 410) return { status: 'gone' }
        if (status === undefined) return { status: 'retry', code: 'network' }
        // 401 and 403 mean the push service rejected our VAPID credentials: a configuration fault, never the device's.
        if (status === 401 || status === 403) return { status: 'retry', code: 'vapid_rejected' }
        if (RETRY_STATUS.has(status)) {
          const after = Number(failure.headers?.['retry-after'])
          return { status: 'retry', code: `http_${status}`, retryAfterSeconds: Number.isFinite(after) && after > 0 ? Math.ceil(after) : undefined }
        }
        return { status: 'failed', code: `http_${status}` }
      }
    },
  }
}
