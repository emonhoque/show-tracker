import 'server-only'
import { requestProvider, type ProviderFailure } from '@/lib/integrations/request.server'
import type { AlertSender, SendOutcome } from '@/lib/admin-alerts/message'
import type { AlertSeverity } from '@/lib/admin-alerts/define'
import type { PushoverCredentials } from '@/lib/admin-alerts/config.server'

/*
 * The only code that talks to Pushover (https://pushover.net/api, read 2026-12-29). One message, one request, through the guarded request that
 * every outside service uses: it always ends, and its log holds the service, the kind of failure, the status and the time, never a key or a text.
 *
 * Nothing is repeated here. Pushover has no key that would make a repeated request harmless, asks for at least five seconds before another try, and blocks an
 * address that keeps sending refused requests; when to try again is decided with the record of attempts in the database.
 */

const ENDPOINT = 'https://api.pushover.net/1/messages.json'
export const PUSHOVER_LIMIT_MS = 8000

/**
 * -1 arrives without a sound, 0 as the device is set, 1 also in quiet hours. Never 2, which repeats until somebody confirms it: that needs the
 * owner's decision.
 */
export const PRIORITY: Record<AlertSeverity, -1 | 0 | 1> = { info: -1, warning: 0, critical: 1 }

function outcomeOf({ kind, status }: ProviderFailure): SendOutcome {
  if (kind === 'rate_limited') return { status: 'failed', failure: 'quota' }
  if (kind === 'rejected' || kind === 'not_found') return { status: 'failed', failure: 'rejected' }
  if (kind === 'unavailable' && status !== undefined && status >= 500) return { status: 'failed', failure: 'unavailable' }
  return { status: 'unknown', failure: kind === 'unavailable' || kind === 'timeout' ? kind : 'bad_response' }
}

export function createPushoverSender({ token, recipient }: PushoverCredentials, options: { fetch?: typeof fetch } = {}): AlertSender {
  return async ({ title, message, severity, link }) => {
    const result = await requestProvider({
      provider: 'Pushover', url: ENDPOINT, timeoutMs: PUSHOVER_LIMIT_MS, fetch: options.fetch,
      init: {
        method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json' }, cache: 'no-store',
        // The keys go to this address and to no other one it might name.
        redirect: 'error',
        body: JSON.stringify({ token, user: recipient, title, message, priority: PRIORITY[severity], ...(link ? { url: link.url, url_title: link.title } : {}) }),
      },
      parse: (body) => {
        const { status, request } = (body ?? {}) as { status?: unknown; request?: unknown }
        if (status !== 1) throw new Error('not accepted')
        return typeof request === 'string' && /^[A-Za-z0-9-]{1,64}$/.test(request) ? request : null
      },
    })
    return result.ok ? { status: 'sent', request: result.value } : outcomeOf(result.failure)
  }
}
