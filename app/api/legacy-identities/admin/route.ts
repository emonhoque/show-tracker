import { NextRequest, NextResponse } from 'next/server'
import { requireAdmin } from '@/lib/admin'
import { createSupabaseAdminClient } from '@/lib/supabase/admin'
import { searchQueryParam } from '@/lib/api-schemas'
import { containsPattern } from '@/lib/request-input'

/**
 * GET /api/legacy-identities/admin — list V1 legacy display names an admin
 * can map to an invitation (P1-APP-19, SCOPE.md P1-13). Defaults to
 * unclaimed identities only, since `private.apply_legacy_claims` never
 * reassigns one already claimed (DEC-007) — mapping a claimed one would be
 * a dead approval. Pass `includeClaimed=true` to see the full register.
 */
export async function GET(request: NextRequest) {
  const admin = await requireAdmin()
  if (!admin.ok) return admin.response

  const { searchParams } = new URL(request.url)
  const includeClaimed = searchParams.get('includeClaimed') === 'true'
  const rawQuery = searchParams.get('q')
  let q: string | undefined
  if (rawQuery !== null) {
    const parsed = searchQueryParam.safeParse(rawQuery)
    if (!parsed.success) {
      return NextResponse.json({ error: 'Invalid search query' }, { status: 400 })
    }
    q = parsed.data
  }

  const supabase = createSupabaseAdminClient()
  let query = supabase
    .from('legacy_identities')
    .select('id, legacy_name, user_id, claimed_at')
    .order('legacy_name', { ascending: true })
    .limit(200)

  if (!includeClaimed) {
    query = query.is('user_id', null)
  }
  if (q) {
    query = query.ilike('legacy_name', containsPattern(q))
  }

  const { data, error } = await query
  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 })
  }

  return NextResponse.json({ identities: data ?? [] })
}
