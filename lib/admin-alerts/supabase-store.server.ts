import 'server-only'
import type { SupabaseClient } from '@supabase/supabase-js'
import type { AlertStore, Claim } from '@/lib/admin-alerts/alerts'

/*
 * The record of administrator alerts (MIG-190) over the service-role client: three functions, no table. Each answers within five seconds or fails, so
 * that a slow database never holds the work an alert is about.
 */

const LIMIT_MS = 5000

class AlertStoreError extends Error {
  readonly code: string
  constructor(code: string) {
    super('The record of administrator alerts did not answer.')
    this.name = 'AlertStoreError'
    this.code = code
  }
}

export function createAlertStore(db: SupabaseClient): AlertStore {
  const ask = async (name: string, args: object): Promise<unknown> => {
    const { data, error } = await db.rpc(name, args).abortSignal(AbortSignal.timeout(LIMIT_MS))
    if (error) throw new AlertStoreError(error.code || 'no_answer')
    return data
  }
  const claimed = (answer: unknown): Claim => {
    if (!answer || typeof (answer as Claim).status !== 'string') throw new AlertStoreError('unexpected_answer')
    return answer as Claim
  }
  return {
    async report({ category, subject, kind, event, facts, rule, onByDefault }) {
      return claimed(await ask('report_admin_alert', { p_category: category, p_subject: subject, p_kind: kind, p_event: event, p_facts: facts, p_rule: rule, p_default: onByDefault }))
    },
    async claim(categories, onByDefault) {
      return claimed(await ask('claim_admin_alert', { p_categories: categories, p_on_by_default: onByDefault }))
    },
    async finish(delivery, outcome) {
      await ask('finish_admin_alert', {
        p_delivery: delivery, p_status: outcome.status, p_failure: outcome.status === 'sent' ? null : outcome.failure, p_request: outcome.status === 'sent' ? outcome.request : null,
      })
    },
  }
}
