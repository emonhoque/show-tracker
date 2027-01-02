// Request validation for presales. Kept apart from lib/presales.ts, which the show page imports, so it does not download zod.
import { z } from 'zod'
import { ianaTimezoneParam } from '@/lib/api-schemas'
import { PRESALE_PROVIDER_MAX, PRESALE_TYPES } from '@/lib/presales'

const optionalText = (schema: z.ZodString) =>
  z.union([z.literal(''), z.null(), z.undefined(), schema]).transform((value) => (value ? value : null))

const presaleFields = z.object({
  type: z.enum(PRESALE_TYPES),
  /** Wall-clock start in `timeZone`, `yyyy-MM-ddTHH:mm`; the server turns it into the instant. */
  startsLocal: z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/, 'Enter the date and time'),
  timeZone: ianaTimezoneParam,
  provider: z.string().trim().min(1, 'Enter the provider').max(PRESALE_PROVIDER_MAX),
  /** An https address only; nothing the member sends is ever fetched by the server. */
  link: optionalText(z.string().trim().max(500).regex(/^https:\/\/[^/\s@<>]+(\/[^\s<>]*)?$/, 'The link must be an https address')),
  /** Only a code that is safe to share with the whole group (it is posted to Discord). */
  code: optionalText(z.string().trim().regex(/^[A-Za-z0-9_-]{2,40}$/, 'A code uses letters, numbers, - and _ (2 to 40 characters)')),
  /** The member's confirmation that a code is not personal or single-use. Required whenever there is a code. */
  codeIsShareable: z.boolean().optional(),
}).strict()

const confirmed = (value: { code: string | null; codeIsShareable?: boolean }) => !value.code || value.codeIsShareable === true
const notConfirmed = { message: 'Confirm that the code is safe to share with the group', path: ['codeIsShareable'] }

export const presaleSchema = presaleFields.refine(confirmed, notConfirmed)

/**
 * Corrects a presale: the whole presale again, with `opened`, what the form was opened with. A detail that equals it was not changed
 * here and stays as it is now (withoutUntouched in lib/presales.ts). Without `opened` everything is replaced.
 */
export const presaleCorrectionSchema = presaleFields.extend({
  opened: z.object({
    type: z.string(), startsLocal: z.string(), timeZone: z.string(), provider: z.string(), link: z.string().nullable(), code: z.string().nullable(),
  }).strict().optional(),
}).refine(confirmed, notConfirmed)

export type PresaleInput = z.infer<typeof presaleSchema>
