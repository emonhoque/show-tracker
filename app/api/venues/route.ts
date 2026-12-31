import { NextRequest, NextResponse } from 'next/server'
import { getAuthenticatedUser } from '@/lib/supabase/server'
import { memberGet } from '@/lib/supabase/member-get'
import { searchQueryParam } from '@/lib/api-schemas'
import { VENUE_COLUMNS, entityWriteError, isMissingTableError } from '@/lib/entities'
import { venueCreateSchema } from '@/lib/entity-schemas'
import { signInNotChecked } from '@/lib/auth/refusal'
import { createRequest, madeBefore, once } from '@/lib/create-once.server'

// Venue identities for the show editor's selector (DEC-137). Runs on the member's session: members read and create
// venues; RLS and column grants decide. Two venues may share a name (different cities, or a renamed room); nothing
// here merges them.

const likePattern = (query: string) => `%${query.replace(/[\\%_]/g, (c) => '\\' + c)}%`

export const GET = memberGet(async ({ supabase }, request: NextRequest) => {
  try {
    const parsed = searchQueryParam.safeParse(new URL(request.url).searchParams.get('q'))
    if (!parsed.success) return NextResponse.json({ error: 'Query parameter is required' }, { status: 400 })

    // A venue also answers to its alternative names (MAINT-22): a match on one is listed with the name it matched, as a
    // suggestion the member still chooses; nothing is linked automatically.
    const pattern = likePattern(parsed.data)
    const [byName, byAlias] = await Promise.all([
      supabase.from('venues').select(`${VENUE_COLUMNS}, shows(count)`).ilike('name', pattern)
        .order('name', { ascending: true }).order('city', { ascending: true }).limit(20),
      supabase.from('venue_aliases').select('venue_id, alias').ilike('alias', pattern).order('alias', { ascending: true }).limit(20),
    ])
    if (byName.error) {
      console.error('Error searching venues:', byName.error)
      return NextResponse.json({ error: 'Search failed' }, { status: 500 })
    }
    // Alternative names only add matches: when MIG-052 is not yet applied (missing table), search answers by name
    // alone, as it did before MAINT-22. Unrelated database or authorization errors are never swallowed.
    if (byAlias.error) {
      if (!isMissingTableError(byAlias.error, 'venue_aliases')) {
        console.error('Error searching venue aliases:', byAlias.error)
        return NextResponse.json({ error: 'Search failed' }, { status: 500 })
      }
      console.error('Venue alternative names unavailable; searching by name only:', byAlias.error)
    }
    const rows = (byName.data ?? []) as unknown as Array<Record<string, unknown> & { id: string }>
    const aliasOf = new Map<string, string>()
    for (const row of (byAlias.error ? [] : byAlias.data ?? []) as Array<{ venue_id: string; alias: string }>) {
      if (!aliasOf.has(row.venue_id)) aliasOf.set(row.venue_id, row.alias)
    }
    const missing = [...aliasOf.keys()].filter((id) => !rows.some((row) => row.id === id))
    if (missing.length > 0 && rows.length < 20) {
      const { data: extra, error: extraError } = await supabase.from('venues').select(`${VENUE_COLUMNS}, shows(count)`)
        .in('id', missing.slice(0, 20 - rows.length)).order('name', { ascending: true })
      if (extraError) {
        console.error('Error searching venues:', extraError)
        return NextResponse.json({ error: 'Search failed' }, { status: 500 })
      }
      rows.push(...((extra ?? []) as unknown as Array<Record<string, unknown> & { id: string }>))
    }
    const venues = rows.map(({ shows, ...venue }) => ({
      ...venue,
      show_count: Array.isArray(shows) ? Number((shows[0] as { count?: number } | undefined)?.count ?? 0) : 0,
      ...(aliasOf.has(venue.id) && !String(venue.name).toLowerCase().includes(parsed.data.toLowerCase())
        ? { matched_alias: aliasOf.get(venue.id) } : {}),
    }))
    return NextResponse.json({ venues })
  } catch (error) {
    console.error('Error in GET /api/venues:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
})

export async function POST(request: NextRequest) {
  try {
    const { supabase, user } = await getAuthenticatedUser()
    if (!user) return signInNotChecked(supabase) ?? NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    const parsed = venueCreateSchema.safeParse(await request.json().catch(() => null))
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.issues[0]?.message ?? 'Invalid request' }, { status: 400 })
    }
    const create = createRequest(request, user.id)
    let { data, error } = await once(supabase.from('venues').insert(parsed.data).select(VENUE_COLUMNS).single(), create)
    const made = madeBefore('venues', error, create)
    if (made) ({ data, error } = await supabase.from('venues').select(VENUE_COLUMNS).eq('id', made).single())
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
