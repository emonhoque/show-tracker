import { NextRequest, NextResponse } from 'next/server'
import { GUIDE_KEY } from '@/lib/explore/catalog'
import { markGuide, memberIsAdmin } from '@/lib/explore/read.server'
import { getActiveMember } from '@/lib/active-member.server'
import { signInNotChecked } from '@/lib/auth/refusal'

// Records that the member opened a guide (WS-K). Called by the guide page after it has rendered in the browser, never by a link or
// its prefetch, so a prefetched page marks nothing. Idempotent. An active member's session only: the award is written with
// the secret-key client, which row-level security does not stop.
export const dynamic = 'force-dynamic'

export async function POST(_request: NextRequest, { params }: { params: Promise<{ key: string }> }) {
  try {
    const { supabase, user } = await getActiveMember()
    if (!user) return signInNotChecked(supabase) ?? NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    const { key } = await params
    if (!GUIDE_KEY.test(key)) return NextResponse.json({ error: 'Guide not found' }, { status: 404 })
    const result = await markGuide(supabase, user.id, await memberIsAdmin(user.id), key)
    if (result.status === 'not_found') return NextResponse.json({ error: 'Guide not found' }, { status: 404 })
    return NextResponse.json({ marked: true, awarded: result.awarded }, { headers: { 'Cache-Control': 'private, no-store' } })
  } catch (error) {
    console.error('Error in POST /api/explore/[key]:', (error as { code?: string })?.code ?? 'unexpected')
    return NextResponse.json({ error: 'Could not save your progress' }, { status: 500 })
  }
}
