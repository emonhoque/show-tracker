import { NextRequest, NextResponse } from 'next/server'
import { getAuthenticatedUser } from '@/lib/supabase/server'
import { searchQueryParam } from '@/lib/api-schemas'
import { VENUE_COLUMNS, entityWriteError, venueFieldsSchema } from '@/lib/entities'

// Venue identities for the show editor's selector (DEC-137). Runs on the member's session: members read and create
// venues; RLS and column grants decide. Two venues may share a name (different cities, or a renamed room); nothing
// here merges them.

const likePattern = (query: string) => `%${query.replace(/[\\%_]/g, (c) => '\\' + c)}%`

export async function GET(request: NextRequest) {
  try {
    const { supabase, user } = await getAuthenticatedUser()
    if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    const parsed = searchQueryParam.safeParse(new URL(request.url).searchParams.get('q'))
    if (!parsed.success) return NextResponse.json({ error: 'Query parameter is required' }, { status: 400 })

    const { data, error } = await supabase
      .from('venues')
      .select(`${VENUE_COLUMNS}, shows(count)`)
      .ilike('name', likePattern(parsed.data))
      .order('name', { ascending: true })
      .order('city', { ascending: true })
      .limit(20)
    if (error) {
      console.error('Error searching venues:', error)
      return NextResponse.json({ error: 'Search failed' }, { status: 500 })
    }
    const venues = ((data ?? []) as unknown as Array<Record<string, unknown>>).map(({ shows, ...venue }) => ({
      ...venue,
      show_count: Array.isArray(shows) ? Number((shows[0] as { count?: number } | undefined)?.count ?? 0) : 0,
    }))
    return NextResponse.json({ venues })
  } catch (error) {
    console.error('Error in GET /api/venues:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}

export async function POST(request: NextRequest) {
  try {
    const { supabase, user } = await getAuthenticatedUser()
    if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    const parsed = venueFieldsSchema.safeParse(await request.json().catch(() => null))
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.issues[0]?.message ?? 'Invalid request' }, { status: 400 })
    }
    const { data, error } = await supabase.from('venues').insert(parsed.data).select(VENUE_COLUMNS).single()
    if (error) {
      const mapped = entityWriteError(error)
      if (mapped.status === 500) console.error('Error creating venue:', error)
      return NextResponse.json({ error: mapped.message }, { status: mapped.status })
    }
    return NextResponse.json({ venue: data }, { status: 201 })
  } catch (error) {
    console.error('Error in POST /api/venues:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
