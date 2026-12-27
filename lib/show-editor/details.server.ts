import 'server-only'
import { z } from 'zod'
import { demoRestriction } from '@/lib/demo/restrictions'
import { presaleSchema } from '@/lib/presale-schemas'
import { PRESALE_MIN_LEAD_MINUTES, presaleInstant } from '@/lib/presales'
import { setInstants } from '@/lib/show-editor/set-times'
import type { SaveDetails } from '@/lib/show-entities'

// What a show request may carry besides the show and its lineup (V2.2.5, DEC-946): the set times the form changed and one new presale. Both
// are saved with the show in one transaction (public.save_show_details). A request without them is saved as before.

const clock = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Enter a set time as hours and minutes.')
const instant = z.string().datetime({ offset: true })
const setTimeSchema = z.strictObject({
  slot: z.number().int().min(0).max(199),
  entry_id: z.string().uuid().nullable(),
  item_id: z.string().uuid().nullable(),
  was: z.strictObject({ starts_at: instant, ends_at: instant.nullable() }).nullable(),
  start: z.union([z.literal(''), clock]),
  end: z.union([z.literal(''), clock]),
})
const setTimesSchema = z.array(setTimeSchema).max(200, 'A lineup can list at most 200 artists.')

type Parsed = { ok: true; details: (startsAt: string, zone: string | null) => SaveDetails | null } | { ok: false; status: number; error: string }

/** Checks both parts before anything is read or written. The set times become instants once the start and the venue's zone are known. */
export function parseSaveDetails(body: Record<string, unknown>): Parsed {
  const times = setTimesSchema.safeParse(body.set_times ?? [])
  if (!times.success) return { ok: false, status: 400, error: times.error.issues[0]?.message ?? 'Invalid set times.' }
  if (times.data.some((set) => set.end && !set.start)) return { ok: false, status: 400, error: 'Enter when each set starts.' }

  let presale: SaveDetails['presale'] = null
  if (body.presale !== undefined && body.presale !== null) {
    if (demoRestriction('presaleReminder')) return { ok: false, status: 403, error: 'Presales cannot be added in the demo.' }
    const parsed = presaleSchema.safeParse(body.presale)
    if (!parsed.success) return { ok: false, status: 400, error: `Presale: ${parsed.error.issues[0]?.message ?? 'Check the details.'}` }
    const startsAt = presaleInstant(parsed.data.startsLocal, parsed.data.timeZone)
    if (!startsAt) return { ok: false, status: 400, error: 'Presale: that date and time does not exist in the chosen time zone.' }
    if (startsAt.getTime() < Date.now() + PRESALE_MIN_LEAD_MINUTES * 60000) {
      return { ok: false, status: 422, error: `The presale must start more than ${PRESALE_MIN_LEAD_MINUTES} minutes from now, so there is time to remind the group.` }
    }
    presale = { type: parsed.data.type, starts_at: startsAt.toISOString(), time_zone: parsed.data.timeZone, provider: parsed.data.provider, link: parsed.data.link, code: parsed.data.code }
  }
  if (times.data.length === 0 && !presale) return { ok: true, details: () => null }
  return {
    ok: true,
    details: (startsAt, zone) => ({
      setTimes: times.data.map(({ slot, entry_id, item_id, was, start, end }) => ({ slot, entry_id, item_id, was, ...setInstants(startsAt, { start, end }, zone) })),
      presale,
    }),
  }
}
