// Compares two catalog snapshots object by object and classifies every difference.
//
// The result is `equivalent` only when every difference is covered by a rule of the policy (an intentional difference with a
// reason and a decision reference). A difference no rule covers is `unexplained` and makes the comparison fail. A rule that
// matches nothing is reported as `unusedRules`: a stale exception is not silently kept.
import { entries, summarize } from './snapshot.mjs'

/**
 * @typedef {{ id: string, sec: string|string[], key?: RegExp|string|string[], kind?: 'only-left'|'only-right'|'changed', when?: (diff: object) => boolean, reason: string, ref: string, optional?: boolean }} Rule
 * `optional` marks a rule that may legitimately match nothing in a given comparison (the generic platform rules).
 * `when` narrows a rule further, for instance to require that two function bodies differ only in their comments.
 */

function ruleMatches(rule, diff) {
  if (!(Array.isArray(rule.sec) ? rule.sec.includes(diff.sec) : rule.sec === diff.sec)) return false
  if (rule.kind && rule.kind !== diff.kind) return false
  if (rule.key !== undefined) {
    const k = rule.key
    const hit = k instanceof RegExp ? k.test(diff.key) : Array.isArray(k) ? k.includes(diff.key) : k === diff.key
    if (!hit) return false
  }
  return rule.when ? rule.when(diff) === true : true
}

/** Raw differences, sorted. `left` and `right` are snapshots. */
export function diffSnapshots(left, right) {
  const out = []
  for (const [id, payload] of left.rows) {
    const [sec, key] = id.split('\u0001')
    if (!right.rows.has(id)) out.push({ sec, key, kind: 'only-left', left: payload })
    else if (right.rows.get(id) !== payload) out.push({ sec, key, kind: 'changed', left: payload, right: right.rows.get(id) })
  }
  for (const [id, payload] of right.rows) {
    if (!left.rows.has(id)) { const [sec, key] = id.split('\u0001'); out.push({ sec, key, kind: 'only-right', right: payload }) }
  }
  return out.sort((a, b) => a.sec.localeCompare(b.sec) || a.key.localeCompare(b.key) || a.kind.localeCompare(b.kind))
}

/**
 * @param {*} left @param {*} right
 * @param {{ rules?: Rule[], ignoreSections?: string[] }} [policy]
 */
export function compareSnapshots(left, right, { rules = [], ignoreSections = [] } = {}) {
  const ignored = new Set(ignoreSections)
  const diffs = diffSnapshots(left, right).filter((d) => !ignored.has(d.sec))
  const used = new Set()
  const explained = [], unexplained = []
  for (const d of diffs) {
    const rule = rules.find((r) => ruleMatches(r, d))
    if (rule) { used.add(rule.id); explained.push({ ...d, rule: rule.id, reason: rule.reason, ref: rule.ref }) } else unexplained.push(d)
  }
  return {
    equivalent: unexplained.length === 0,
    leftSummary: summarize(left), rightSummary: summarize(right),
    differences: diffs.length, explained, unexplained,
    unusedRules: rules.filter((r) => !r.optional && !used.has(r.id)).map((r) => r.id),
    objects: { left: entries(left).filter((e) => !ignored.has(e.sec)).length, right: entries(right).filter((e) => !ignored.has(e.sec)).length },
  }
}

/** Sanitized text report: object identities and rule ids only, never payloads (payloads can carry function source). */
export function formatReport(result, { leftName = 'left', rightName = 'right' } = {}) {
  const lines = [`Catalog comparison ${leftName} vs ${rightName}: ${result.equivalent ? 'EQUIVALENT' : 'NOT EQUIVALENT'} (${result.objects.left} and ${result.objects.right} objects, ${result.differences} differences, ${result.explained.length} intentional, ${result.unexplained.length} unexplained)`]
  for (const d of result.unexplained) lines.push(`  UNEXPLAINED ${d.kind} ${d.sec} ${d.key}`)
  const byRule = new Map()
  for (const d of result.explained) byRule.set(d.rule, (byRule.get(d.rule) ?? 0) + 1)
  for (const [rule, n] of byRule) lines.push(`  intentional ${rule}: ${n}`)
  if (result.unusedRules.length) lines.push(`  unused rules: ${result.unusedRules.join(', ')}`)
  return lines.join('\n')
}
