import { NextRequest, NextResponse } from 'next/server'
import { permissionSession } from '@/lib/admin-session.server'
import { uuidParam } from '@/lib/api-schemas'
import { VENUE_PLACE_EMBED } from '@/lib/place-label'
import { toGroup } from '@/lib/group-membership.server'

const LIMIT = 30
/** How many shows an act's name, or groups a group's name, may point to in one search: their ids travel in the address. */
const NAMED = 100

/**
 * Shows that can be put into this group: `in=none` (the default) the ones without a group, `in=other` the ones in another group, with
 * that group. Only whoever manages groups changes a group's shows, so only they get the list. `when` narrows to upcoming (soonest first) or past; otherwise newest first. `q` finds a title, venue, city, an act of the
 * lineup or, with `in=other`, the other group's name. Shows already in this group are never listed.
 */
export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const session = await toGroup(permissionSession('groups.manage'))
    if (!session.ok) return session.response
    const { supabase } = session
    const id = uuidParam.safeParse((await params).id)
    if (!id.success) return NextResponse.json({ error: 'Invalid group ID' }, { status: 400 })

    // Strip characters that are syntax in a PostgREST filter list or an ilike pattern.
    const search = new URL(request.url).searchParams
    const elsewhere = search.get('in') === 'other'
    const when = search.get('when')
    const q = (search.get('q') ?? '').replace(/[^\p{L}\p{N} '’.-]/gu, ' ').trim().slice(0, 60)

    let query = supabase.from('shows').select(`id, title, date_time, venue, city, poster_url, ${VENUE_PLACE_EMBED}, zone:venues(time_zone), group:show_series(id, name, type)`)
    query = elsewhere ? query.not('series_id', 'is', null).neq('series_id', id.data) : query.is('series_id', null)
    if (when === 'upcoming') query = query.gte('date_time', new Date().toISOString())
    if (when === 'past') query = query.lt('date_time', new Date().toISOString())
    if (q) {
      const pattern = `%${q}%`
      const [acts, groups] = await Promise.all([
        supabase.from('show_lineup').select('show_id').ilike('billed_name', pattern).limit(NAMED),
        elsewhere ? supabase.from('show_series').select('id').ilike('name', pattern).limit(NAMED) : null,
      ])
      if (acts.error || groups?.error) {
        console.error('Database error:', acts.error ?? groups?.error)
        return NextResponse.json({ error: 'Could not search shows' }, { status: 500 })
      }
      const playing = [...new Set((acts.data ?? []).map((row) => row.show_id as string))]
      const named = (groups?.data ?? []).map((row) => row.id as string)
      query = query.or([
        `title.ilike.${pattern}`, `venue.ilike.${pattern}`, `city.ilike.${pattern}`,
        ...(playing.length ? [`id.in.(${playing.join(',')})`] : []), ...(named.length ? [`series_id.in.(${named.join(',')})`] : []),
      ].join(','))
    }
    // One more than is listed, to say when there are others.
    const { data, error } = await query.order('date_time', { ascending: when === 'upcoming' }).order('id', { ascending: true }).limit(LIMIT + 1)
    if (error) {
      console.error('Database error:', error)
      return NextResponse.json({ error: 'Could not search shows' }, { status: 500 })
    }
    return NextResponse.json({ shows: (data ?? []).slice(0, LIMIT), more: (data?.length ?? 0) > LIMIT }, { headers: { 'Cache-Control': 'private, no-store' } })
  } catch (error) {
    console.error('API error:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
