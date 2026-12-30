import { NextRequest } from 'next/server'
import { z } from 'zod'
import { adminReply, permissionSession } from '@/lib/admin-session.server'
import { RELEASE_STATUS_FILTERS, RELEASE_SORTS } from '@/lib/release-apple-music'

// MAINT-21 (21E): the Release Management directory. Whoever may manage releases, checked here and again inside the database
// function (public.admin_release_apple_music, MIG-051), which filters, sorts and pages on the server. Read-only.

const querySchema = z.object({
  search: z.string().trim().max(100).optional(),
  status: z.enum(RELEASE_STATUS_FILTERS).default('all'),
  sort: z.enum(RELEASE_SORTS).default('newest'),
  offset: z.coerce.number().int().min(0).max(100_000).default(0),
  limit: z.coerce.number().int().min(1).max(100).default(50),
})

export async function GET(request: NextRequest) {
  try {
    const session = await permissionSession('releases.manage')
    if (!session.ok) return session.response
    const params = new URL(request.url).searchParams
    const parsed = querySchema.safeParse({
      search: params.get('search') ?? undefined, status: params.get('status') ?? undefined, sort: params.get('sort') ?? undefined,
      offset: params.get('offset') ?? undefined, limit: params.get('limit') ?? undefined,
    })
    if (!parsed.success) return adminReply({ error: 'Invalid filter' }, 400)
    const { data, error } = await session.supabase.rpc('admin_release_apple_music', { p_filter: parsed.data })
    if (error) {
      if (error.code === '42501') return adminReply({ error: 'You don’t have permission to manage releases.' }, 403)
      console.error('Error reading the release directory:', error.code ?? 'unexpected')
      return adminReply({ error: 'Could not load releases. Try again.' }, 500)
    }
    return adminReply(data)
  } catch (error) {
    console.error('Error in GET /api/releases/apple-music:', (error as { code?: string })?.code ?? 'unexpected')
    return adminReply({ error: 'Internal server error' }, 500)
  }
}
