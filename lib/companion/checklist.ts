import { z } from 'zod'

/*
 * The readiness checklist (FT-0173): optional, personal, never a gate. Three built-in reminders the member ticks, the ticket
 * line derived from the member's own ticket record (never ticked by hand, so it cannot disagree with it), and up to
 * CHECKLIST_CUSTOM_MAX reminders of the member's own. Stored rows: public.companion_checklist_items.
 */

export const CHECKLIST_BUILTINS = ['transport', 'policies', 'essentials'] as const
export type ChecklistBuiltin = (typeof CHECKLIST_BUILTINS)[number]

export const CHECKLIST_BUILTIN_LABELS: Record<ChecklistBuiltin, string> = {
  transport: 'Plan the trip there and back',
  policies: 'Check the bag and ID policy',
  essentials: 'Phone charged, ID and earplugs',
}

export const CHECKLIST_CUSTOM_MAX = 20
export const CHECKLIST_LABEL_MAX = 120

export interface ChecklistRow {
  id: string
  builtin: ChecklistBuiltin | null
  label: string | null
  done: boolean
  created_at: string
}

export type ChecklistLine =
  | { key: 'tickets'; kind: 'tickets'; label: string; done: boolean }
  | { key: string; kind: 'builtin'; builtin: ChecklistBuiltin; label: string; done: boolean }
  | { key: string; kind: 'custom'; id: string; label: string; done: boolean }

/**
 * The checklist as shown: tickets first (null when there is nothing to say, for example no RSVP), then the built-in items,
 * then the member's own in the order they were added.
 */
export function checklistLines(rows: readonly ChecklistRow[], tickets: { done: boolean; label: string } | null): ChecklistLine[] {
  const lines: ChecklistLine[] = []
  if (tickets) lines.push({ key: 'tickets', kind: 'tickets', label: tickets.label, done: tickets.done })
  for (const builtin of CHECKLIST_BUILTINS) {
    const row = rows.find((candidate) => candidate.builtin === builtin)
    lines.push({ key: `builtin:${builtin}`, kind: 'builtin', builtin, label: CHECKLIST_BUILTIN_LABELS[builtin], done: row?.done ?? false })
  }
  const custom = rows.filter((row) => row.builtin === null && row.label)
    .sort((a, b) => a.created_at.localeCompare(b.created_at) || a.id.localeCompare(b.id))
  for (const row of custom) lines.push({ key: `custom:${row.id}`, kind: 'custom', id: row.id, label: row.label as string, done: row.done })
  return lines
}

export const checklistProgress = (lines: readonly ChecklistLine[]) => ({ done: lines.filter((line) => line.done).length, total: lines.length })

// A show, or for a festival the first day of the edition (lib/companion/lifecycle.ts currentEdition).
const target = z.strictObject({ show_id: z.uuid() })

/** POST: tick or untick a built-in item, or add a reminder of the member's own. */
export const checklistCreateInput = z.union([
  z.strictObject({ target, builtin: z.enum(CHECKLIST_BUILTINS), done: z.boolean() }),
  z.strictObject({ target, label: z.string().trim().min(1, 'Write the reminder first.').max(CHECKLIST_LABEL_MAX, `A reminder can be at most ${CHECKLIST_LABEL_MAX} characters.`) }),
])

/** PATCH: tick or untick one of the member's own reminders. */
export const checklistUpdateInput = z.strictObject({ id: z.uuid(), done: z.boolean() })
