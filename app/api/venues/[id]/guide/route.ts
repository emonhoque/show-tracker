import { NextRequest } from 'next/server'
import { z } from 'zod'
import type { SupabaseClient } from '@supabase/supabase-js'
import { adminReply, permissionSession } from '@/lib/admin-session.server'
import { uuidParam } from '@/lib/api-schemas'
import { KINDS, isEmpty, type Value } from '@/lib/data-transfer/kinds'
import { VENUE_FULL_COLUMNS, type VenueIdentity } from '@/lib/entities'
import { GUIDE_FIELDS, type GuideField } from '@/lib/venue-guide'

// Where a venue is and its practical guide (FT-0296, FT-0146, MIG-128). For whoever may manage venues (MIG-162). The values are read by the same rules as in an
// import file (lib/data-transfer/kinds.ts), and saved only when nobody changed them since the form was opened.
const field = z.enum(GUIDE_FIELDS)
const bodySchema = z.strictObject({
  expected: z.partialRecord(field, z.union([z.string().max(2000), z.array(z.string().max(200)).max(8), z.null()])),
  /** As typed; an empty text clears the field. */
  set: z.partialRecord(field, z.string().max(2000)),
})
async function readFull(db: SupabaseClient, id: string): Promise<VenueIdentity | null> {
  const { data, error } = await db.from('venues').select(VENUE_FULL_COLUMNS).eq('id', id).maybeSingle<VenueIdentity>()
  if (error) throw error
  return data
}

/** The venue with its guide, for the form: whether or not members are shown the guides. */
export async function GET(_request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const session = await permissionSession('venues.manage')
    if (!session.ok) return session.response
    const id = uuidParam.safeParse((await params).id)
    if (!id.success) return adminReply({ error: 'Invalid venue ID' }, 400)
    const venue = await readFull(session.supabase, id.data)
    return venue ? adminReply({ venue }) : adminReply({ error: 'Venue not found' }, 404)
  } catch (error) {
    console.error('Error in GET /api/venues/[id]/guide:', (error as { code?: string })?.code ?? 'unexpected')
    return adminReply({ error: 'Could not read the guide.' }, 500)
  }
}

const RULES = new Map(KINDS.venues.fields.flatMap((entry) => (entry.column ? [[entry.column, entry] as const] : [])))

export async function PUT(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const session = await permissionSession('venues.manage')
    if (!session.ok) return session.response
    const id = uuidParam.safeParse((await params).id)
    if (!id.success) return adminReply({ error: 'Invalid venue ID' }, 400)
    const body = bodySchema.safeParse(await request.json().catch(() => null))
    if (!body.success) return adminReply({ error: 'Invalid request' }, 400)
    const set: Partial<Record<GuideField, Value>> = {}, expected: Partial<Record<GuideField, Value>> = {}
    for (const [key, written] of Object.entries(body.data.set) as Array<[GuideField, string]>) {
      const rule = RULES.get(key)!
      const read = written.trim() ? rule.check!(written.trim()) : { ok: true as const, value: null }
      if (!read.ok) return adminReply({ error: `${rule.label}: ${read.error}`, field: key }, 400)
      set[key] = isEmpty(read.value) ? null : read.value
      expected[key] = body.data.expected[key] ?? null
    }
    if (Object.keys(set).length === 0) return adminReply({ error: 'Nothing was changed.' }, 400)
    const { data, error } = await session.supabase.rpc('save_venue_guide', { p_venue_id: id.data, p_expected: expected, p_set: set })
    if (error) {
      if (error.code === 'PT409') return adminReply({ error: 'Someone else changed this guide while you were editing. Reopen it to see their version.' }, 409)
      if (error.code === '22023') return adminReply({ error: error.hint === 'https' ? 'A web address must start with https://.' : 'One of these values is not allowed.' }, 400)
      if (error.code === '42501') return adminReply({ error: 'You don’t have permission to change this.' }, 403)
      throw error
    }
    if (!data) return adminReply({ error: 'Venue not found' }, 404)
    return adminReply({ venue: await readFull(session.supabase, id.data) })
  } catch (error) {
    console.error('Error in PUT /api/venues/[id]/guide:', (error as { code?: string })?.code ?? 'unexpected')
    return adminReply({ error: 'Could not save the guide.' }, 500)
  }
}
