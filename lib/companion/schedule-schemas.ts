// What the timetable and day-of information routes accept. Apart from lib/companion/schedule.ts, which the pages import (Home among
// them), so a validation library never reaches the browser with it (tests/infrastructure/client-imports.test.mjs).
import { z } from 'zod'
import { DAY_OF_DETAILS_MAX, SCHEDULE_KINDS, SCHEDULE_LABEL_MAX, SCHEDULE_MAX_ITEMS, SCHEDULE_STAGE_MAX } from '@/lib/companion/schedule'
import { STAGE_COLORS_MAX } from '@/lib/companion/stage-colors'

const time = (iso: string) => Date.parse(iso)
const trimmed = (max: number) => z.string().trim().min(1).max(max)

export const scheduleItemInput = z.strictObject({
  id: z.uuid().optional(),
  kind: z.enum(SCHEDULE_KINDS),
  label: trimmed(SCHEDULE_LABEL_MAX),
  entry_id: z.uuid().nullable().optional(),
  stage: z.string().trim().max(SCHEDULE_STAGE_MAX).nullable().optional().transform((value) => value || null),
  starts_at: z.iso.datetime({ offset: true }),
  ends_at: z.iso.datetime({ offset: true }).nullable().optional(),
}).refine((item) => !item.ends_at || time(item.ends_at) > time(item.starts_at), { message: 'An end time must be after its start.', path: ['ends_at'] })
  .refine((item) => !item.entry_id || item.kind === 'set', { message: 'Only a set can name a lineup artist.', path: ['entry_id'] })

export const scheduleSaveInput = z.strictObject({
  items: z.array(scheduleItemInput).max(SCHEDULE_MAX_ITEMS),
  known_ids: z.array(z.uuid()).max(SCHEDULE_MAX_ITEMS).default([]),
  /** Stages this day had that were renamed: their festival colours go along (MIG-146). */
  renames: z.array(z.strictObject({ from: trimmed(SCHEDULE_STAGE_MAX), to: trimmed(SCHEDULE_STAGE_MAX) })).max(STAGE_COLORS_MAX).default([]),
})

export const dayOfDetailsInput = z.strictObject({
  details: z.string().max(DAY_OF_DETAILS_MAX * 2).nullable().transform((value) => value?.trim() || null)
    .refine((value) => value === null || value.length <= DAY_OF_DETAILS_MAX, { message: `Day-of information can be at most ${DAY_OF_DETAILS_MAX.toLocaleString('en-US')} characters.` }),
  auto_tab: z.boolean(),
})
