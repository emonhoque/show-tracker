// MAINT-19A: the model behind one expense editing session for one show. The editor keeps every addition, edit and
// removal as a draft and saves them together (PUT /api/shows/[id]/costs, MIG-047). Pure functions only, so the session
// rules are tested without a browser (tests/shows-and-attendance/expense-editing.test.mjs).

import { formatMinorToDecimal, leastAmount, parseAmountToMinorUnits, type CostCategory, type CostRecord } from '@/lib/costs'

export interface ExpenseDraft {
  /** Stable key for React and focus: the expense id, or a local key for a new item. */
  key: string
  /** The saved expense this draft edits; absent for a new item. */
  original?: CostRecord
  category: CostCategory
  /** What the member typed, in dollars. */
  amount: string
  note: string
  /** Marked for removal; only saved expenses are marked (a new item is simply dropped). */
  removed: boolean
}

export type DraftState = 'new' | 'edited' | 'removed' | 'unchanged'

export interface ExpenseChanges {
  expected: Array<{ id: string; updated_at: string }>
  inserts: Array<{ category: CostCategory; amount_minor: number; note: string | null }>
  updates: Array<{ id: string; category: CostCategory; amount_minor: number; note: string | null }>
  deletes: string[]
}

export const draftsFrom = (costs: readonly CostRecord[]): ExpenseDraft[] => costs.map((cost) => ({
  key: cost.id,
  original: cost,
  category: cost.category,
  amount: formatMinorToDecimal(cost.amount_minor),
  note: cost.note ?? '',
  removed: false,
}))

/** The draft's amount in cents, by the rule of its category (a ticket may be free), or null. */
const cents = (draft: ExpenseDraft) => parseAmountToMinorUnits(draft.amount, leastAmount(draft.category))

let counter = 0
export function newDraft(category: CostCategory = 'ticket'): ExpenseDraft {
  counter += 1
  return { key: `new-${Date.now().toString(36)}-${counter}`, category, amount: '', note: '', removed: false }
}

const cleanNote = (note: string) => note.trim().slice(0, 200) || null

/** A new item the member never filled in (no amount, no note) is left out rather than reported as an error. */
export const isBlank = (draft: ExpenseDraft) => !draft.original && !draft.amount.trim() && !draft.note.trim()

export function draftState(draft: ExpenseDraft): DraftState {
  if (!draft.original) return 'new'
  if (draft.removed) return 'removed'
  const original = draft.original
  const amount = cents(draft)
  return draft.category !== original.category || amount !== original.amount_minor || cleanNote(draft.note) !== (original.note ?? null)
    ? 'edited' : 'unchanged'
}

/** The amount error of one draft, or null. Removed and blank drafts are never in error. */
export function draftError(draft: ExpenseDraft): string | null {
  if (draft.removed || isBlank(draft)) return null
  if (!draft.amount.trim()) return 'Enter an amount'
  if (cents(draft) !== null) return null
  return leastAmount(draft.category) === 0 ? 'Enter a valid amount, or 0 for a free ticket' : 'Enter a valid amount greater than zero'
}

/** Total of what the list would hold after saving: kept and new items with a valid amount. */
export function draftTotal(drafts: readonly ExpenseDraft[]): number {
  return drafts.reduce((sum, draft) => (draft.removed ? sum : sum + (cents(draft) ?? 0)), 0)
}

export function changeCounts(drafts: readonly ExpenseDraft[]) {
  const counts = { added: 0, edited: 0, removed: 0 }
  for (const draft of drafts) {
    const state = draftState(draft)
    if (state === 'new' && !isBlank(draft)) counts.added++
    else if (state === 'edited') counts.edited++
    else if (state === 'removed') counts.removed++
  }
  return counts
}

export const hasChanges = (drafts: readonly ExpenseDraft[]) => {
  const { added, edited, removed } = changeCounts(drafts)
  return added + edited + removed > 0
}

/** "2 new, 1 edited, 1 to remove" (or "No changes yet"). */
export function changeSummary(drafts: readonly ExpenseDraft[]): string {
  const { added, edited, removed } = changeCounts(drafts)
  const parts = [added && `${added} new`, edited && `${edited} edited`, removed && `${removed} to remove`].filter(Boolean)
  return parts.length ? parts.join(', ') : 'No changes yet'
}

/** The save request for a session, or the keys of the drafts that must be fixed first. */
export function buildChanges(loaded: readonly CostRecord[], drafts: readonly ExpenseDraft[]):
  { ok: true; changes: ExpenseChanges } | { ok: false; invalid: string[] } {
  const invalid = drafts.filter((draft) => draftError(draft) !== null).map((draft) => draft.key)
  if (invalid.length) return { ok: false, invalid }
  const changes: ExpenseChanges = {
    expected: loaded.map((cost) => ({ id: cost.id, updated_at: cost.updated_at })),
    inserts: [], updates: [], deletes: [],
  }
  for (const draft of drafts) {
    const state = draftState(draft)
    if (state === 'removed') changes.deletes.push(draft.original!.id)
    else if (state === 'new' && !isBlank(draft)) {
      changes.inserts.push({ category: draft.category, amount_minor: cents(draft)!, note: cleanNote(draft.note) })
    } else if (state === 'edited') {
      changes.updates.push({ id: draft.original!.id, category: draft.category, amount_minor: cents(draft)!, note: cleanNote(draft.note) })
    }
  }
  return { ok: true, changes }
}
