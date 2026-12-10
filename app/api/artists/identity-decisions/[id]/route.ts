import { NextRequest } from 'next/server'
import { z } from 'zod'
import { uuidParam } from '@/lib/api-schemas'
import { adminReply, adminSession } from '@/lib/admin-session.server'

// WP-02 (B-91, MIG-053, option A of the review model): close an open "different artist" decision as Keep separate or
// Dismiss. Administrators only. Consolidating two identities is not part of this (it stays a runbook step).
const reviewSchema = z.strictObject({
  action: z.enum(['keep_separate', 'dismiss']),
  note: z.string().trim().max(500, 'A note is at most 500 characters.').nullable().optional(),
})

export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const session = await adminSession()
    if (!session.ok) return session.response
    const id = uuidParam.safeParse((await params).id)
    if (!id.success) return adminReply({ error: 'Invalid decision ID' }, 400)
    const body = reviewSchema.safeParse(await request.json().catch(() => null))
    if (!body.success) return adminReply({ error: body.error.issues[0]?.message ?? 'Invalid request' }, 400)

    const { data, error } = await session.supabase.rpc('review_artist_identity_decision', {
      p_id: id.data, p_action: body.data.action, p_note: body.data.note ?? null,
    })
    if (error) {
      console.error('Error reviewing identity decision:', error.code ?? 'unexpected')
      return adminReply({ error: error.code === '42501' ? 'Only administrators can review decisions.' : 'Could not save the review' }, error.code === '42501' ? 403 : 500)
    }
    const status = (data as { status?: string } | null)?.status
    if (status === 'not_found') return adminReply({ error: 'Decision not found' }, 404)
    if (status === 'stale') return adminReply({ error: 'This decision was already reviewed. Reload the list.' }, 409)
    return adminReply({ status })
  } catch (error) {
    console.error('Error in POST /api/artists/identity-decisions/[id]:', (error as { code?: string })?.code ?? 'unexpected')
    return adminReply({ error: 'Internal server error' }, 500)
  }
}
