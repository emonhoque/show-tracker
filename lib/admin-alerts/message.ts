import type { AlertDefinition, AlertSeverity, AlertStage } from '@/lib/admin-alerts/define'
import { clip, isInternalPath } from '@/lib/notifications/text'

/*
 * One alert in words, for whichever channel sends it. The words come from the category, the facts are checked again (they may have waited in the
 * database while the application changed), and the link leads to a page of Administration, which asks for the sign-in. It carries no credential.
 */

export interface AlertMessage { title: string; message: string; severity: AlertSeverity; link: { url: string; title: string } | null }

export type SendFailure = 'rejected' | 'quota' | 'unavailable' | 'timeout' | 'bad_response'
/** `sent`: Pushover accepted it, which is all it says. `unknown`: no usable answer, so it may have arrived. */
export type SendOutcome = { status: 'sent'; request: string | null } | { status: 'failed' | 'unknown'; failure: SendFailure }

/** A channel for administrator alerts. Another one would be another function of this shape. */
export type AlertSender = (message: AlertMessage) => Promise<SendOutcome>

/** In front of every title: the same phone also hears about other things of the owner's. */
export const TITLE_PREFIX = 'Show Tracker · '

/** What Pushover takes, in characters. */
export const MESSAGE_LIMITS = { title: 250, message: 1024, url: 512, linkTitle: 100 } as const
const ADMINISTRATION = /^\/profile\/settings\/admin(?:[/?]|$)/

/** "about 3 hours", "a few minutes": how long something has been going on. */
export function lasting(minutes: number): string {
  const said = (count: number, unit: string) => `about ${count} ${unit}${count === 1 ? '' : 's'}`
  if (minutes < 5) return 'a few minutes'
  if (minutes < 60) return said(Math.round(minutes / 5) * 5, 'minute')
  if (minutes < 48 * 60) return said(Math.round(minutes / 60), 'hour')
  return said(Math.round(minutes / (24 * 60)), 'day')
}

const ESCALATED = { info: 'warning', warning: 'critical', critical: 'critical' } as const satisfies Record<AlertSeverity, AlertSeverity>

export interface ClaimedAlert { stage: AlertStage; subject: string; reports: number; minutes: number; facts: unknown }

/** The message, or null when the stored report no longer fits its category: it is then dropped, never sent half understood. */
export function alertMessage(definition: AlertDefinition, claim: ClaimedAlert, origin: string | null): AlertMessage | null {
  const facts = definition.facts.safeParse(claim.facts)
  if (!facts.success || !Object.hasOwn(definition.subjects, claim.subject)) return null
  const subject = definition.subjects[claim.subject]
  const words = claim.stage === 'recovery'
    ? { title: `${subject}: working again`, message: `The problem lasted ${lasting(claim.minutes)}.` }
    : definition.words({ subject, facts: facts.data, count: claim.reports, lasting: lasting(claim.minutes) })
  const urgent = claim.stage === 'reminder' && definition.rule.kind === 'failure' && definition.rule.escalate
  return {
    title: clip(`${TITLE_PREFIX}${claim.stage === 'reminder' ? 'Still: ' : ''}${words.title}`, MESSAGE_LIMITS.title),
    message: clip(words.message, MESSAGE_LIMITS.message),
    severity: claim.stage === 'recovery' ? 'info' : urgent ? ESCALATED[definition.severity] : definition.severity,
    link: adminLink(origin, definition.path),
  }
}

export function adminLink(origin: string | null, path: string): AlertMessage['link'] {
  if (!origin || !isInternalPath(path) || !ADMINISTRATION.test(path)) return null
  const url = `${origin}${path}`
  return url.length <= MESSAGE_LIMITS.url ? { url, title: 'Open Administration' } : null
}
