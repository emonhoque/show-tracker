import type { z } from 'zod'

/*
 * What an alert category is made of (README.md). Pure and client-safe: no key, no request, no database.
 */

export type AlertSeverity = 'info' | 'warning' | 'critical'

/** `alert`: first told. `reminder`: still wrong. `recovery`: it works again. */
export type AlertStage = 'alert' | 'reminder' | 'recovery'

/** Something is wrong until it is over: told once, perhaps reminded of, and its end told if anybody heard of its beginning. */
export interface FailureRule {
  kind: 'failure'
  /** Reports in a row before the first alert, and how long at least two reports may lie apart instead (for a job that runs rarely). */
  after: { reports: number; orMinutes?: number }
  /** At least this long between two messages about one subject that keeps failing and recovering. */
  cooldownMinutes: number
  /** While it lasts, said again after this time. Null: never. */
  remindAfterHours: number | null
  tellRecovery: boolean
  /** Escalation: a reminder is one step more urgent than the first message. For what must not stay broken for days. */
  escalate?: boolean
  /** Without another report for this long it is taken as over, and nothing is said. */
  forgetAfterHours: number
}

/** Single things that happen. The first is told at once, what follows within the pause is counted into the next message. */
export interface NewsRule { kind: 'news'; cooldownMinutes: number; forgetAfterHours: number }

export type AlertRule = FailureRule | NewsRule

export interface AlertWords { title: string; message: string }
export interface AlertContext<Facts> {
  /** What it is about, in words, from the category's own list. */
  subject: string
  facts: Facts
  /** Failures in a row, or how many new things this one message stands for. */
  count: number
  /** How long it has been going on, in words ("about 3 hours"). */
  lasting: string
}

export interface AlertDefinition<Subject extends string = string, Facts extends z.ZodType<object> = z.ZodType<object>, Rule extends AlertRule = AlertRule> {
  /** The switch in Administration. */
  label: string
  description: string
  /** `reserved`: the contract stands, nothing reports it yet, so no switch is shown and a report is ignored. `active`: the switch appears by itself. */
  status: 'reserved' | 'active'
  /**
   * A new category starts off. Only a recorded decision of the owner can make one start on, and "on" still means nothing until Pushover's keys are
   * there and an administrator turned the channel on.
   */
  onByDefault: false | { decision: string }
  severity: AlertSeverity
  rule: Rule
  /** Everything it can be about, with the words for it. A fixed list, so a report can never carry an address, a name or free text. */
  subjects: Record<Subject, string>
  /** What a report may add: numbers and words from fixed lists, never free text (checked by tests/administration/admin-alerts.test.mjs). */
  facts: Facts
  /** The page that shows more, below /profile/settings/admin. It asks for the sign-in itself. */
  path: string
  words: (context: AlertContext<z.output<Facts>>) => AlertWords
}

/** Keeps a category's own subjects, facts and rule in its type, so that a report is checked where it is written. */
export const defineAlert = <const Subject extends string, Facts extends z.ZodType<object>, const Rule extends AlertRule>(
  definition: AlertDefinition<Subject, Facts, Rule>,
): AlertDefinition<Subject, Facts, Rule> => definition

// `never` in the words: a list of categories is read through its own types, and only the sender calls them, with checked facts.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type AlertRegistry = Record<string, AlertDefinition<any, any, AlertRule>>

type SubjectOf<D> = D extends { subjects: Record<infer S extends string, string> } ? S : never
type FactsOf<D> = D extends { facts: infer F extends z.ZodType } ? z.input<F> : never

/** One report. News names its event, so that the same one reported twice counts once. */
export type AlertReport<R extends AlertRegistry> = { [Category in keyof R & string]:
  { category: Category; subject: SubjectOf<R[Category]>; facts: FactsOf<R[Category]> } & (R[Category]['rule'] extends NewsRule ? { event: string } : { event?: never })
}[keyof R & string]

/** The end of a failure. */
export type AlertEnd<R extends AlertRegistry> = { [Category in keyof R & string]:
  R[Category]['rule'] extends FailureRule ? { category: Category; subject: SubjectOf<R[Category]> } : never
}[keyof R & string]
