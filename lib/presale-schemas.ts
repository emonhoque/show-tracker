// Request validation for presales. Kept apart from lib/presales.ts, which the show page imports, so it does not download zod.
import { z } from 'zod'
import { ianaTimezoneParam } from '@/lib/api-schemas'
import { PRESALE_PROVIDER_MAX, PRESALE_TYPES } from '@/lib/presales'

const optionalText = (schema: z.ZodString) =>
  z.union([z.literal(''), z.null(), z.undefined(), schema]).transform((value) => (value ? value : null))

/** The same shape adds a presale (POST) and corrects one (PUT, a full replacement). */
export const presaleSchema = z.object({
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
}).strict().refine((value) => !value.code || value.codeIsShareable === true, {
  message: 'Confirm that the code is safe to share with the group',
  path: ['codeIsShareable'],
})

export type PresaleInput = z.infer<typeof presaleSchema>
