// Request validation for groups. Kept apart from lib/series.ts, which lists and cards import, so they do not download zod.
import { z } from 'zod'
import { isTrustedBlobUrl } from '@/lib/blob-store'
import { SERIES_DESCRIPTION_MAX, SERIES_NAME_MAX } from '@/lib/series'
import { SERIES_TYPES } from '@/lib/types'

const trimmed = z.string().trim()
// Empty text clears an optional field (null); a field that was not sent stays undefined, so an edit that omits it
// leaves it as it is instead of wiping it.
const emptyToNull = (value: string | null | undefined) => (value === undefined ? undefined : value || null)
const artworkUrl = z.string().max(2048).refine(isTrustedBlobUrl, 'Artwork must be an image uploaded to Show Tracker')
const seriesTypeSchema = z.enum(SERIES_TYPES, { error: 'Choose a group type' })

/** Fields of a series a member may write. Empty text clears the optional fields. */
export const seriesFieldsSchema = z.object({
  name: trimmed.min(1, 'Give the group a name').max(SERIES_NAME_MAX, `Use at most ${SERIES_NAME_MAX} characters for the name`),
  description: z.union([z.literal(''), trimmed.max(SERIES_DESCRIPTION_MAX, `Use at most ${SERIES_DESCRIPTION_MAX} characters for the description`), z.null()])
    .optional().transform(emptyToNull),
  artwork_url: z.union([z.literal(''), artworkUrl, z.null()]).optional().transform(emptyToNull),
}).strict()

export const seriesCreateSchema = seriesFieldsSchema.extend({ type: seriesTypeSchema })

/** Edits are partial: only the keys sent change. */
export const seriesPatchSchema = z.object({
  name: seriesFieldsSchema.shape.name.optional(),
  description: seriesFieldsSchema.shape.description,
  artwork_url: seriesFieldsSchema.shape.artwork_url,
  type: seriesTypeSchema.optional(),
}).strict().refine((value) => Object.keys(value).length > 0, 'Nothing to change')

/** Shows to put into a group. `moves` names the ones the member agreed to take out of another group, and which (lib/group-membership.ts). */
export const seriesShowIdsSchema = z.object({
  show_ids: z.array(z.string().uuid()).min(1).max(100),
  moves: z.array(z.object({ show_id: z.string().uuid(), from: z.string().uuid() }).strict()).max(100).optional(),
}).strict()

/** `series_id` accepted by Add Show and Edit Show: a UUID, or empty/null for none. */
export const showSeriesIdSchema = z.union([z.string().uuid(), z.literal(''), z.null()])
