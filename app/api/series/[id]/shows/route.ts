import { NextRequest, NextResponse } from 'next/server'
import { permissionSession } from '@/lib/admin-session.server'
import { uuidParam } from '@/lib/api-schemas'
import { seriesShowIdsSchema } from '@/lib/series-schemas'
import type { GroupName } from '@/lib/group-membership'
import { toGroup, groupRefusal, moveQuestion, type GroupedShow } from '@/lib/group-membership.server'

/**
 * Places existing shows in the group, for whoever may manage groups (also in the database, MIG-163). Only `series_id` changes on those shows, so attendance, tickets, expenses and Journal cards stay
 * as they are. A show in another group is moved only when `moves` says from which group: otherwise nothing is written and the answer
 * lists what would move and what stays behind (409, `moving`, `notes`). A show that is already here is left alone and not counted.
 */
export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const session = await toGroup(permissionSession('groups.manage'))
    if (!session.ok) return session.response
    const { supabase } = session
    const id = uuidParam.safeParse((await params).id)
    if (!id.success) return NextResponse.json({ error: 'Invalid group ID' }, { status: 400 })

    let body: unknown
    try {
      body = await request.json()
    } catch {
      return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 })
    }
    const parsed = seriesShowIdsSchema.safeParse(body)
    if (!parsed.success) return NextResponse.json({ error: 'Choose at least one show' }, { status: 400 })
    const ids = [...new Set(parsed.data.show_ids)]

    const { data: current, error: readError } = await supabase.from('shows').select('id, title, date_time, series_id, group:show_series(id, name, type)').in('id', ids)
      .overrideTypes<GroupedShow[], { merge: false }>()
    if (readError) {
      console.error('Database error:', readError)
      return NextResponse.json({ error: 'Could not add shows to the group' }, { status: 500 })
    }
    if (current.length !== ids.length) return NextResponse.json({ error: 'Some of those shows no longer exist. Nothing was added.', added: 0 }, { status: 409 })

    const confirmed = new Map((parsed.data.moves ?? []).map((move) => [move.show_id, move.from]))
    const adding = current.filter((show) => show.series_id !== id.data)
    const moving = adding.filter((show) => show.series_id !== null)
    const unasked = moving.filter((show) => confirmed.get(show.id) !== show.series_id)
    if (unasked.length > 0) {
      const { data: to, error: groupError } = await supabase.from('show_series').select('id, name, type').eq('id', id.data).maybeSingle().overrideTypes<GroupName, { merge: false }>()
      if (groupError) throw groupError
      if (!to) return NextResponse.json({ error: 'Group not found' }, { status: 404 })
      return NextResponse.json({ error: 'Some of those shows are in another group', ...await moveQuestion(supabase, moving, to) }, { status: 409, headers: { 'Cache-Control': 'private, no-store' } })
    }
    if (adding.length === 0) return NextResponse.json({ added: 0 }, { headers: { 'Cache-Control': 'private, no-store' } })

    // Written only where each show still is: one somebody grouped or moved since the read is not taken from there.
    const from = [...new Set(moving.map((show) => show.series_id!))]
      .map((group) => `and(series_id.eq.${group},id.in.(${moving.filter((show) => show.series_id === group).map((show) => show.id).join(',')}))`)
    const { data, error } = await supabase.from('shows').update({ series_id: id.data }).in('id', adding.map((show) => show.id))
      .or(['series_id.is.null', ...from].join(',')).select('id')
    if (error?.code === '23503') return NextResponse.json({ error: 'Group not found' }, { status: 404 })
    if (error?.code === '42501') return groupRefusal()
    if (error) {
      console.error('Database error:', error)
      return NextResponse.json({ error: 'Could not add shows to the group' }, { status: 500 })
    }
    if ((data?.length ?? 0) !== adding.length) {
      return NextResponse.json({ error: 'Some of those shows were changed meanwhile and were not added', added: data?.length ?? 0 }, { status: 409 })
    }
    return NextResponse.json({ added: adding.length }, { headers: { 'Cache-Control': 'private, no-store' } })
  } catch (error) {
    console.error('API error:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
