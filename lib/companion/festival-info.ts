import { z } from 'zod'
import { isTrustedBlobUrl } from '@/lib/blob-store'
import { STAGE_COLORS_MAX, STAGE_NAME_MAX } from '@/lib/companion/stage-colors'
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

const hex = z.string().trim().regex(/^#[0-9a-fA-F]{6}$/, 'Use a color like #2f9e6f.')
const trustedPicture = z.string().trim().refine((value) => isTrustedBlobUrl(value), 'Upload the picture first.').nullable()

/**
 * Any part of the festival's look; a part left out is unchanged (FT-0174, MIG-145). `{ accent: null }` alone still means
 * "no colour of its own", as it did before logos, banners and stage colours.
 */
export const brandingInput = z.strictObject({
  accent: hex.nullable().optional(),
  logo_url: trustedPicture.optional(),
  banner_url: trustedPicture.optional(),
  stage_colors: z.record(z.string().trim().min(1).max(STAGE_NAME_MAX), hex)
    .refine((value) => Object.keys(value).length <= STAGE_COLORS_MAX, `At most ${STAGE_COLORS_MAX} stages.`)
    .optional(),
}).refine((value) => Object.keys(value).length > 0, 'Nothing to change.')
