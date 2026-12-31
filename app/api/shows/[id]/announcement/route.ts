import { NextRequest } from 'next/server'
import { z } from 'zod'
import { adminReply, adminSession } from '@/lib/admin-session.server'
import { uuidParam } from '@/lib/api-schemas'

/*
 * An administrator asks for one upcoming show to be announced on Discord, or sees what became of an earlier request. Both are the
 * administrator's own session calling the database, which checks the rights again and writes the request. Nothing is sent from here.
 */

const request = z.strictObject({
  /** The announcement the administrator saw and wants to send again. */
  again_of: z.string().uuid().optional(),
})

type Context = { params: Promise<{ id: string }> }

const refused = (error: { code?: string; message: string }) => {
  if (error.code === '42501') return adminReply({ error: 'Only administrators can announce shows' }, 403)
  if (error.code === 'P0002') return adminReply({ error: 'Show not found' }, 404)
  if (error.code === '55000') return adminReply({ error: error.message }, 409)
  return null
}

export async function GET(_incoming: NextRequest, { params }: Context) {
  try {
    const session = await adminSession()
    if (!session.ok) return session.response
    const id = uuidParam.safeParse((await params).id)
    if (!id.success) return adminReply({ error: 'Invalid show ID' }, 400)
    const { data, error } = await session.supabase.rpc('show_announcement_state', { p_show_id: id.data })
    if (error) return refused(error) ?? Promise.reject(error)
    return adminReply(data)
  } catch (error) {
    console.error('Error in GET /api/shows/[id]/announcement:', (error as { code?: string })?.code ?? 'unexpected')
    return adminReply({ error: 'Internal server error' }, 500)
  }
}

export async function POST(incoming: NextRequest, { params }: Context) {
  try {
    const session = await adminSession()
    if (!session.ok) return session.response
    const id = uuidParam.safeParse((await params).id)
    if (!id.success) return adminReply({ error: 'Invalid show ID' }, 400)
    const parsed = request.safeParse(await incoming.json().catch(() => null))
    if (!parsed.success) return adminReply({ error: 'Invalid request' }, 400)
    const { data, error } = await session.supabase.rpc('request_show_announcement', { p_show_id: id.data, p_again_of: parsed.data.again_of ?? null })
    if (error) return refused(error) ?? Promise.reject(error)
    return adminReply(data)
  } catch (error) {
    console.error('Error in POST /api/shows/[id]/announcement:', (error as { code?: string })?.code ?? 'unexpected')
    return adminReply({ error: 'Internal server error' }, 500)
  }
}
