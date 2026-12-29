import { NextRequest } from 'next/server'
import { z } from 'zod'
import { adminReply, permissionSession } from '@/lib/admin-session.server'
import { trustedAvatarUrl } from '@/lib/avatar-url'
import { CORRECTION_KINDS, type AdminCorrection, type CorrectionKind } from '@/lib/corrections'
import { CORRECTION_PERMISSIONS } from '@/lib/permissions'

// The corrections members ask for (V2.3.6, FT-0408): for full administrators, and for a delegate the kinds of record they manage. Which ones those are
// is decided by the database for every request, on the caller's own session. An answer never changes the record.
export const dynamic = 'force-dynamic'

export interface CorrectionPage { kinds: CorrectionKind[]; total: number; corrections: AdminCorrection[] }

const filters = z.object({ state: z.enum(['open', 'answered']).default('open'), kind: z.enum(CORRECTION_KINDS).nullable(), id: z.uuid().nullable() })
const NOT_YOURS = { error: 'You do not answer corrections.' }

export async function GET(request: NextRequest) {
  try {
    const session = await permissionSession(CORRECTION_PERMISSIONS)
    if (!session.ok) return session.response
    const query = request.nextUrl.searchParams
    if (query.has('count')) {
      const { data, error } = await session.supabase.rpc('count_open_corrections')
      if (error?.code === '42501') return adminReply(NOT_YOURS, 403)
      if (error) throw error
      return adminReply({ open: data as number })
    }
    const wanted = filters.safeParse({ state: query.get('state') ?? undefined, kind: query.get('kind'), id: query.get('id') })
    if (!wanted.success) return adminReply({ error: 'That filter does not exist.' }, 400)
    const { data, error } = await session.supabase.rpc('admin_corrections', { p_state: wanted.data.state, p_kind: wanted.data.kind, p_limit: 100, p_id: wanted.data.id })
    if (error?.code === '42501') return adminReply(NOT_YOURS, 403)
    if (error || !data) throw error ?? new Error('No answer about the corrections')
    const page = data as CorrectionPage
    return adminReply({ ...page, corrections: page.corrections.map((one) => ({ ...one, requests: one.requests.map((asked) => ({ ...asked, avatar_url: trustedAvatarUrl(asked.avatar_url) })) })) } satisfies CorrectionPage)
  } catch (error) {
    console.error('Error in GET /api/admin/corrections:', (error as { code?: string })?.code ?? 'unexpected')
    return adminReply({ error: 'Could not read the corrections.' }, 500)
  }
}

const answer = z.strictObject({ id: z.uuid(), state: z.enum(['done', 'declined']), reason: z.string().max(1000).nullish() })
const NOW: Record<string, string> = { done: 'It was marked as done in the meantime.', declined: 'It was declined in the meantime.', withdrawn: 'The member took it back in the meantime.' }

export async function PATCH(request: NextRequest) {
  try {
    const session = await permissionSession(CORRECTION_PERMISSIONS)
    if (!session.ok) return session.response
    const read = answer.safeParse(await request.json().catch(() => null))
    if (!read.success) return adminReply({ error: 'This answer could not be read.' }, 400)
    const { data, error } = await session.supabase.rpc('answer_correction', { p_id: read.data.id, p_state: read.data.state, p_reason: read.data.reason ?? null })
    if (error?.code === '22023') return adminReply({ error: error.message }, 400)
    if (error?.code === '42501') return adminReply(NOT_YOURS, 403)
    if (error) throw error
    const { status, state, answered } = data as { status: string; state?: string; answered?: number }
    if (status === 'answered') return adminReply({ error: NOW[state ?? ''] ?? 'It was answered in the meantime.', stale: true }, 409)
    if (status === 'not_found') return adminReply({ error: 'This correction could not be found.' }, 404)
    return adminReply({ status, answered })
  } catch (error) {
    console.error('Error in PATCH /api/admin/corrections:', (error as { code?: string })?.code ?? 'unexpected')
    return adminReply({ error: 'Could not be saved. Try again.' }, 500)
  }
}
