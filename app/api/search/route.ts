import { NextRequest, NextResponse } from 'next/server'
import { getAuthenticatedUser } from '@/lib/supabase/server'
import { globalSearchQuery, searchGroups, type SearchRows } from '@/lib/global-search'

// Global search (Phase 8A.1). Runs on the member's own session: public.global_search is SECURITY INVOKER, so RLS and
// the table grants decide what can be found. No privileged client.

const PRIVATE = { 'Cache-Control': 'private, no-store' }

export async function GET(request: NextRequest) {
  try {
    const { supabase, user } = await getAuthenticatedUser()
    if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401, headers: PRIVATE })
    const parsed = globalSearchQuery.safeParse(new URL(request.url).searchParams.get('q'))
    if (!parsed.success) {
      return NextResponse.json({ error: 'Search with 2 to 60 characters.' }, { status: 400, headers: PRIVATE })
    }

    const { data, error } = await supabase.rpc('global_search', { p_query: parsed.data })
    if (error || !data) {
      // The code and message only: what the member typed stays out of the log.
      console.error('Global search failed:', error?.code, error?.message)
      return NextResponse.json({ error: 'Search failed' }, { status: 500, headers: PRIVATE })
    }
    return NextResponse.json({ groups: searchGroups(data as SearchRows) }, { headers: PRIVATE })
  } catch (error) {
    console.error('Error in GET /api/search:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500, headers: PRIVATE })
  }
}
