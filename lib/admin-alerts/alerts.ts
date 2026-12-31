import type { AlertEnd, AlertRegistry, AlertReport, AlertRule, AlertStage } from '@/lib/admin-alerts/define'
import { alertMessage, type AlertMessage, type AlertSender, type SendFailure, type SendOutcome } from '@/lib/admin-alerts/message'

/*
 * What happens with a report: it is checked against its category, the store says whether a message is due (and claims it), the sender sends it, and
 * the store is told how it ended. Nothing here throws, whatever fails: an alert never fails the work it is about, and its own failure is
 * a line in the log and the outcome of the attempt, never another alert.
 */

export type ReportKind = 'failing' | 'over' | 'news'
export interface StoredRule { reports: number; minutes: number | null; cooldown: number; remind: number | null; forget: number; recovery: boolean }
export type Claim =
  | { status: 'send'; delivery: number; category: string; subject: string; stage: AlertStage; reports: number; minutes: number; facts: unknown }
  | { status: 'off'; reason: 'channel' | 'category' }
  | { status: 'held'; reason: string }
  | { status: 'known' | 'nothing' }

/** What is remembered between servers. In production the functions of MIG-190. Each may throw. */
export interface AlertStore {
  report(input: { category: string; subject: string; kind: ReportKind; event: string | null; facts: object; rule: StoredRule; onByDefault: boolean }): Promise<Claim>
  claim(categories: string[], onByDefault: string[]): Promise<Claim>
  finish(delivery: number, outcome: SendOutcome | { status: 'failed'; failure: 'not_understood' }): Promise<void>
}

export type AlertOutcome =
  | { status: 'delivered' }
  /** Tried, or meant to be. `store`: the database did not answer, so nothing was sent. */
  | { status: 'failed'; failure: SendFailure | 'store' | 'not_understood' }
  /** Not switched on: nothing was recorded and nothing left the server. */
  | { status: 'disabled'; reason: 'demo' | 'not_configured' | 'unusable' | 'tests_only' | 'reserved' | 'channel' | 'category' }
  /** On, and rightly silent: below the threshold, already told, within the pause, or waiting for its turn. */
  | { status: 'quiet'; reason: string }
  /** The report does not fit its category: a mistake in the code that made it. */
  | { status: 'invalid' }

export interface AlertParts<R extends AlertRegistry> {
  registry: R
  /** Null with the reason: nothing is recorded or sent. Asked for each report. */
  channel: () => { sender: AlertSender; store: AlertStore; origin: string | null } | { off: 'demo' | 'not_configured' | 'unusable' | 'tests_only' }
}

const HOUR = 60
export function storedRule(rule: AlertRule): StoredRule {
  return rule.kind === 'news'
    ? { reports: 1, minutes: null, cooldown: rule.cooldownMinutes, remind: null, forget: rule.forgetAfterHours * HOUR, recovery: false }
    : {
        reports: rule.after.reports, minutes: rule.after.orMinutes ?? null, cooldown: rule.cooldownMinutes,
        remind: rule.remindAfterHours === null ? null : rule.remindAfterHours * HOUR, forget: rule.forgetAfterHours * HOUR, recovery: rule.tellRecovery,
      }
}

const EVENT = /^[A-Za-z0-9:_-]{1,80}$/
/** More than one message is sent only when others were waiting; the scheduled job takes the rest. No other is begun after 15 seconds. */
const MOST_AT_ONCE = 5
const BEGIN_WITHIN_MS = 15_000

export function createAdminAlerts<R extends AlertRegistry>({ registry, channel }: AlertParts<R>) {
  const on = Object.keys(registry).filter((category) => registry[category].status === 'active')
  const onByDefault = on.filter((category) => registry[category].onByDefault !== false)
  type Open = Extract<ReturnType<AlertParts<R>['channel']>, { store: AlertStore }>

  const note = (what: string, error: unknown) => console.error(`Administrator alert: ${what}:`, (error as { code?: string })?.code ?? (error instanceof Error ? error.name : 'unexpected'))

  /** Sends one claimed message and records how it ended. */
  async function send({ sender, store, origin }: Open, claim: Extract<Claim, { status: 'send' }>): Promise<AlertOutcome> {
    let message: AlertMessage | null = null
    try {
      message = Object.hasOwn(registry, claim.category) ? alertMessage(registry[claim.category], claim, origin) : null
    } catch (error) { note('the words of a category failed', error) }
    let outcome: SendOutcome | { status: 'failed'; failure: 'not_understood' } = { status: 'failed', failure: 'not_understood' }
    if (message) {
      try { outcome = await sender(message) } catch (error) { note('the sender failed', error); outcome = { status: 'unknown', failure: 'unavailable' } }
    }
    // Unrecorded, the attempt ends as "may have arrived" by itself after a minute.
    try { await store.finish(claim.delivery, outcome) } catch (error) { note('the outcome was not recorded', error) }
    return outcome.status === 'sent' ? { status: 'delivered' } : { status: 'failed', failure: outcome.failure }
  }

  /** What else is owed and due, one after the other. Stops at the first that does not go through. */
  async function sendWaiting(open: Open, most: number, latest = Infinity): Promise<{ sent: number; failed: number }> {
    const until = Math.min(latest, Date.now() + BEGIN_WITHIN_MS)
    let sent = 0
    for (; sent < most && Date.now() < until; sent++) {
      let claim: Claim
      try { claim = await open.store.claim(on, onByDefault) } catch (error) { note('the store did not answer', error); return { sent, failed: 1 } }
      if (claim.status !== 'send') return { sent, failed: 0 }
      if ((await send(open, claim)).status !== 'delivered') return { sent, failed: 1 }
    }
    return { sent, failed: 0 }
  }

  async function report(category: string, subject: string, kind: ReportKind, facts: unknown, event: string | null): Promise<AlertOutcome> {
    try {
      const definition = Object.hasOwn(registry, category) ? registry[category] : null
      const checked = kind === 'over' ? { success: true as const, data: {} } : definition?.facts.safeParse(facts)
      if (!definition || !checked?.success || !Object.hasOwn(definition.subjects, subject) || (definition.rule.kind === 'news') !== (kind === 'news') || (kind === 'news') !== (event !== null && EVENT.test(event))) {
        console.error('Administrator alert: a report does not fit its category:', definition ? category : 'unknown category')
        return { status: 'invalid' }
      }
      if (definition.status !== 'active') return { status: 'disabled', reason: 'reserved' }
      const open = channel()
      if ('off' in open) return { status: 'disabled', reason: open.off }
      let claim: Claim
      try {
        claim = await open.store.report({ category, subject, kind, event, facts: checked.data, rule: storedRule(definition.rule), onByDefault: definition.onByDefault !== false })
      } catch (error) { note('the store did not answer', error); return { status: 'failed', failure: 'store' } }
      if (claim.status === 'off') return { status: 'disabled', reason: claim.reason }
      if (claim.status !== 'send') return { status: 'quiet', reason: claim.status === 'held' ? claim.reason : claim.status }
      const outcome = await send(open, claim)
      if (outcome.status === 'delivered') await sendWaiting(open, MOST_AT_ONCE - 1)
      return outcome
    } catch (error) {
      note('unexpected', error)
      return { status: 'failed', failure: 'store' }
    }
  }

  return {
    /** Something failed again, or one new thing happened. Call it for each failure: the category decides when it is worth a message. */
    report: ({ category, subject, facts, event }: AlertReport<R>) => {
      const kind = Object.hasOwn(registry, category) && registry[category].rule.kind === 'news' ? 'news' : 'failing'
      return report(category, subject as string, kind, facts, event ?? null)
    },
    /** It works. Call it for each success; it says something only when a failure was told and the category tells recoveries. */
    over: ({ category, subject }: AlertEnd<R>) => report(category, subject as string, 'over', {}, null),
    /** One step for the scheduled job that exists: sends what a pause, a limit or an outage held back. No message is begun after `latest`, in milliseconds. */
    sendHeld: async (latest?: number): Promise<{ sent: number; failed: number }> => {
      try {
        const open = on.length ? channel() : { off: 'not_configured' as const }
        return 'off' in open ? { sent: 0, failed: 0 } : await sendWaiting(open, MOST_AT_ONCE, latest)
      } catch (error) { note('unexpected', error); return { sent: 0, failed: 1 } }
    },
  }
}
