import { z } from 'zod'
import { FESTIVAL_INFO_KINDS, INFO_BODY_MAX, INFO_TITLE_MAX, isInfoUrl, type FestivalInfoKind } from '@/lib/companion/festival-info-items'

// What an administrator's requests may say. The information itself: festival-info-items.ts.
export * from '@/lib/companion/festival-info-items'

const text = (max: number) => z.string().trim().min(1).max(max)
const optionalText = (max: number) => z.string().trim().max(max).nullish().transform((value) => (value ? value : null))
const optionalUrl = z.string().trim().nullish().transform((value) => (value ? value : null)).refine((value) => value === null || isInfoUrl(value), 'Use a link that starts with https://.')

export const infoInput = z.strictObject({
  kind: z.enum(FESTIVAL_INFO_KINDS.map((kind) => kind.id) as [FestivalInfoKind, ...FestivalInfoKind[]]),
  title: text(INFO_TITLE_MAX),
  body: optionalText(INFO_BODY_MAX),
  url: optionalUrl,
  sort_order: z.number().int().min(0).max(9999).optional(),
})
export const infoPatch = infoInput.partial()

export const brandingInput = z.strictObject({
  accent: z.string().trim().regex(/^#[0-9a-fA-F]{6}$/, 'Use a colour like #2f9e6f.').nullable(),
})
