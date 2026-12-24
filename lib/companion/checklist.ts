import { z } from 'zod'
import { CHECKLIST_BUILTINS, CHECKLIST_LABEL_MAX } from '@/lib/companion/checklist-lines'

// What the checklist's requests may say. The checklist itself: checklist-lines.ts.
export * from '@/lib/companion/checklist-lines'

// A show, or for a festival the first day of the edition (lib/companion/lifecycle.ts currentEdition).
const target = z.strictObject({ show_id: z.uuid() })

/** POST: tick or untick a built-in item, or add a reminder of the member's own. */
export const checklistCreateInput = z.union([
  z.strictObject({ target, builtin: z.enum(CHECKLIST_BUILTINS), done: z.boolean() }),
  z.strictObject({ target, label: z.string().trim().min(1, 'Write the reminder first.').max(CHECKLIST_LABEL_MAX, `A reminder can be at most ${CHECKLIST_LABEL_MAX} characters.`) }),
])

/** PATCH: tick or untick one of the member's own reminders. */
export const checklistUpdateInput = z.strictObject({ id: z.uuid(), done: z.boolean() })
