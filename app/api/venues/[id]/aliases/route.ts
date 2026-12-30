import { NextRequest } from 'next/server'
import { uuidParam } from '@/lib/api-schemas'
import { adminReply, permissionSession } from '@/lib/admin-session.server'
import { aliasBody } from '@/lib/admin-directories'

// MAINT-22 (22B, B4): a venue's alternative names. For whoever may manage venues, checked here and inside public.add_venue_alias /
// public.remove_venue_alias (MIG-162), the only write path to venue_aliases. The database refuses an alias another venue
// in the same city already answers to, and records each change in the audit log.
//   POST   { alias }   add one alternative name
//   DELETE { alias }   remove one

const MESSAGES: Record<string, { status: number; error: string }> = {
  not_found: { status: 404, error: 'Venue not found.' },
  same_as_name: { status: 409, error: 'That is already the venue’s name.' },
  unchanged: { status: 200, error: '' },
}

type Session = Awaited<ReturnType<typeof permissionSession>>
async function change(asked: Promise<Session>, request: NextRequest, params: Promise<{ id: string }>, fn: 'add_venue_alias' | 'remove_venue_alias') {
  try {
    const session = await asked
    if (!session.ok) return session.response
    const id = uuidParam.safeParse((await params).id)
    if (!id.success) return adminReply({ error: 'Invalid venue ID' }, 400)
    const body = aliasBody.safeParse(await request.json().catch(() => null))
    if (!body.success) return adminReply({ error: body.error.issues[0]?.message ?? 'Invalid request' }, 400)
    const { data, error } = await session.supabase.rpc(fn, { p_venue_id: id.data, p_alias: body.data.alias })
    if (error) {
      if (error.code === '42501') return adminReply({ error: 'You don’t have permission to change the other names of a venue.' }, 403)
      if (error.code === '22023') return adminReply({ error: 'Enter an alternative name of 1 to 200 characters.' }, 400)
      console.error('Error changing a venue alias:', error.code ?? 'unexpected')
      return adminReply({ error: 'Could not save the change. Try again.' }, 500)
    }
    const result = data as { status: string; aliases?: string[]; conflict?: { name: string; city: string } }
    if (result.status === 'ambiguous') {
      return adminReply({ error: `${result.conflict?.name ?? 'Another venue'} in ${result.conflict?.city ?? 'the same city'} already uses that name, so it would be ambiguous.`, conflict: result.conflict }, 409)
    }
    const mapped = MESSAGES[result.status]
    if (mapped && mapped.status !== 200) return adminReply({ error: mapped.error }, mapped.status)
    return adminReply(result)
  } catch (error) {
    console.error('Error in /api/venues/[id]/aliases:', (error as { code?: string })?.code ?? 'unexpected')
    return adminReply({ error: 'Internal server error' }, 500)
  }
}

export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  return change(permissionSession('venues.manage'), request, params, 'add_venue_alias')
}

export async function DELETE(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  return change(permissionSession('venues.manage'), request, params, 'remove_venue_alias')
}
