import { NextRequest, NextResponse } from 'next/server'
import { searchQueryParam } from '@/lib/api-schemas'
import { getAuthenticatedUser } from '@/lib/supabase/server'

// Find an artist Show Tracker already knows by name, to put on the bucket list (WS-G). The member's own session reads the shared
// artists table (members may read it); no music service is called, so this costs one small indexed read.
export async function GET(request: NextRequest) {
  try {
    const { supabase, user } = await getAuthenticatedUser()
    if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    const parsed = searchQueryParam.safeParse(request.nextUrl.searchParams.get('q'))
    if (!parsed.success) return NextResponse.json({ error: 'Enter a name to search for.' }, { status: 400 })
    const term = parsed.data.replace(/[\\%_,()]/g, ' ').trim()
    if (!term) return NextResponse.json({ artists: [] })
    const { data, error } = await supabase.from('artists').select('id, artist_name, disambiguation, image_url')
      .ilike('artist_name', `%${term}%`).order('artist_name').limit(8)
    if (error) { console.error('Error searching artists for the bucket list:', error.code ?? 'unknown'); return NextResponse.json({ error: 'Search failed' }, { status: 500 }) }
    return NextResponse.json({ artists: data ?? [] }, { headers: { 'Cache-Control': 'private, no-store' } })
  } catch (error) {
    console.error('Error in GET /api/bucket-list/artists:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
