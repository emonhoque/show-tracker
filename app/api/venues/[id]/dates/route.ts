import { NextRequest } from 'next/server'
import { z } from 'zod'
import { adminReply, adminSession } from '@/lib/admin-session.server'
import { uuidParam } from '@/lib/api-schemas'
import { isCalendarTimeZone } from '@/lib/calendar-time-zone'
import { saveCorrection, workOutCorrection } from '@/lib/venue-dates/correction.server'

// The time zone of a venue with shows, and their start times (FT-0404, DEC-957). Administrators only. Without `print` it answers what would
// change and writes nothing; with it, it saves exactly that, or says that something changed in the meantime.
const bodySchema = z.strictObject({
  time_zone: z.union([z.string().max(64).refine(isCalendarTimeZone, 'That is not a time zone name.'), z.null()]),
  answers: z.record(z.uuid(), z.enum(['written', 'start'])).default({}),
  print: z.string().regex(/^[0-9a-f]{64}$/).optional(),
})

export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const session = await adminSession()
    if (!session.ok) return session.response
    const id = uuidParam.safeParse((await params).id)
    if (!id.success) return adminReply({ error: 'Invalid venue ID' }, 400)
    const body = bodySchema.safeParse(await request.json().catch(() => null))
    if (!body.success) return adminReply({ error: body.error.issues[0]?.message ?? 'Invalid request' }, 400)
    const correction = await workOutCorrection(session.supabase, id.data, body.data.time_zone, body.data.answers, new Date())
    if (!correction) return adminReply({ error: 'Venue not found' }, 404)
    if (!body.data.print) return adminReply({ preview: correction.preview })
    const changed = () => adminReply({ error: 'Something changed since this preview. Nothing was saved: check it again.', preview: correction.preview }, 409)
    if (body.data.print !== correction.preview.print) return changed()
    const result = await saveCorrection(session.userId, correction)
    if (result.status === 'unanswered') return adminReply({ error: 'Answer for every show first.' }, 400)
    if (result.status === 'not_found') return adminReply({ error: 'Venue not found' }, 404)
    if (result.status !== 'saved') return changed()
    return adminReply({ time_zone: body.data.time_zone, shows: result.shows })
  } catch (error) {
    console.error('Error in POST /api/venues/[id]/dates:', (error as { cause?: { code?: string } })?.cause?.code ?? 'unexpected')
    return adminReply({ error: 'The dates could not be worked out. Nothing was saved.' }, 500)
  }
}
