import 'server-only'
import type { ProviderFailure } from '@/lib/integrations/request.server'
import type { ADMIN_ALERTS } from '@/lib/admin-alerts/categories'

/*
 * How an outside service answered, for the alert category `integrations`. The one place that talks to a service calls it after each request:
 *
 *   serviceAnswered('weather', answerOf(result))
 *
 * It does nothing at all, and loads nothing, unless this is production with a key for alerts; the engine then checks the rest. It never delays the caller, and says
 * little: a success is what keeps two unrelated failures of one
 * day from reading as "it no longer works", so it has to be told too, but not on every page view. Each server tells a success at most every five minutes and a failure at
 * most once a minute, and a change at once. So five failures in a row are minutes of an outage, never one page whose five requests failed together.
 */

export type Service = keyof typeof ADMIN_ALERTS.integrations.subjects
export type ServiceProblem = ProviderFailure['kind'] | 'credentials'
/** Null: the answer says nothing about the service, because the question was wrong or the caller gave up. */
export type ServiceAnswer = 'works' | ServiceProblem | null

/** "There is no such artist" is a good answer. A question the service cannot use (400, 422) is about that question. */
export function answerOf(result: { ok: true } | { ok: false; failure: ProviderFailure }): ServiceAnswer {
  if (result.ok) return 'works'
  const { kind, status } = result.failure
  if (kind === 'not_found') return 'works'
  if (status === 401 || status === 403) return 'credentials'
  return status === 400 || status === 422 ? null : kind
}

/** The same for a request that is not made through `requestProvider`. */
export const answerOfStatus = (status: number): ServiceAnswer => (status < 400 ? 'works'
  : answerOf({ ok: false, failure: { kind: status === 404 ? 'not_found' : status === 429 ? 'rate_limited' : status >= 500 ? 'unavailable' : 'rejected', status } }))

const SAY_AGAIN_MS = { works: 5 * 60_000, fails: 60_000 }
const said = new Map<Service, { how: keyof typeof SAY_AGAIN_MS; at: number }>()

export function serviceAnswered(service: Service, answer: ServiceAnswer, now = Date.now()): void {
  if (answer === null || process.env.VERCEL_ENV !== 'production' || !process.env.PUSHOVER_APP_TOKEN) return
  const how = answer === 'works' ? 'works' : 'fails', last = said.get(service)
  if (last?.how === how && now - last.at < SAY_AGAIN_MS[how]) return
  said.set(service, { how, at: now })
  void Promise.all([import('@/lib/after-answer'), import('@/lib/admin-alerts/index.server')]).then(([{ afterAnswer }, { adminAlertOver, reportAdminAlert }]) => afterAnswer('Administrator alert', () => answer === 'works'
    ? adminAlertOver({ category: 'integrations', subject: service })
    : reportAdminAlert({ category: 'integrations', subject: service, facts: { problem: answer } }))).catch(() => { console.error('Administrator alert: an answer of an outside service was not told') })
}
