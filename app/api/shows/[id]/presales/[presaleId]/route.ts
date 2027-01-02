import { NextRequest, NextResponse } from 'next/server'
import { uuidParam } from '@/lib/api-schemas'
import { demoRestriction } from '@/lib/demo/restrictions'
import { presaleFailure } from '@/lib/presale-api'
import { presaleCorrectionSchema } from '@/lib/presale-schemas'
import { presaleInstant, withoutUntouched, type ShowPresale } from '@/lib/presales'
import { getAuthenticatedUser } from '@/lib/supabase/server'
import { signInNotChecked } from '@/lib/auth/refusal'

/*
 * One presale (FT-0314). Same rules as the collection route: the session is the identity, the database functions
 * decide who may change a presale (its creator, or whoever may manage shows) and whether its reminder can still change.
 *
 * PUT     the full presale again, to correct it (a changed start moves the one reminder; it never adds another), with what the form was
 *         opened with: a detail that was not changed there stays as it is now
 * DELETE  cancel the presale and its reminder, while the reminder has not been claimed for delivery
 */

const noStore = { headers: { 'Cache-Control': 'private, no-store' } }
type Params = { params: Promise<{ id: string; presaleId: string }> }

async function ids(params: Params['params']) {
  const { id, presaleId } = await params
  const show = uuidParam.safeParse(id)
  const presale = uuidParam.safeParse(presaleId)
  return show.success && presale.success ? { showId: show.data, presaleId: presale.data } : null
}

export async function PUT(request: NextRequest, { params }: Params) {
  try {
    const { supabase, user } = await getAuthenticatedUser()
    if (!user) return signInNotChecked(supabase) ?? NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    const restricted = demoRestriction('presaleReminder')
    if (restricted) return restricted
    const target = await ids(params)
    if (!target) return NextResponse.json({ error: 'Invalid ID' }, { status: 400 })

    let body: unknown
    try {
      body = await request.json()
    } catch {
      return NextResponse.json({ error: 'Invalid request' }, { status: 400 })
    }
    const parsed = presaleCorrectionSchema.safeParse(body)
    if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0]?.message ?? 'Invalid presale details' }, { status: 400 })
    const startsAt = presaleInstant(parsed.data.startsLocal, parsed.data.timeZone)
    if (!startsAt) return NextResponse.json({ error: 'That date and time does not exist in the chosen time zone' }, { status: 400 })

    const { opened, ...asked } = { ...parsed.data, startsAt: startsAt.toISOString() }
    let presale: Omit<typeof asked, 'type' | 'startsLocal' | 'codeIsShareable'> & { type: string } = asked
    if (opened) {
      const { data, error } = await supabase.rpc('list_show_presales', { p_show_id: target.showId })
      if (error) {
        console.error('Presale read failed:', error.code)
        return presaleFailure(error)
      }
      const now = ((data ?? []) as ShowPresale[]).find(({ id }) => id === target.presaleId)
      if (!now) return NextResponse.json({ error: 'Presale not found' }, { status: 404 })
      presale = withoutUntouched(asked, opened, now)
    }

    const { error } = await supabase.rpc('save_show_presale', {
      p_show_id: target.showId,
      p_presale_id: target.presaleId,
      p_type: presale.type,
      p_starts_at: presale.startsAt,
      p_time_zone: presale.timeZone,
      p_provider: presale.provider,
      p_link: presale.link,
      p_code: presale.code,
    })
    if (error) {
      console.error('Presale update failed:', error.code)
      return presaleFailure(error)
    }
    return NextResponse.json({ ok: true }, noStore)
  } catch (error) {
    console.error('API error:', error instanceof Error ? error.message : 'unknown')
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}

export async function DELETE(_request: NextRequest, { params }: Params) {
  try {
    const { supabase, user } = await getAuthenticatedUser()
    if (!user) return signInNotChecked(supabase) ?? NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    const restricted = demoRestriction('presaleReminder')
    if (restricted) return restricted
    const target = await ids(params)
    if (!target) return NextResponse.json({ error: 'Invalid ID' }, { status: 400 })

    const { error } = await supabase.rpc('cancel_show_presale', { p_presale_id: target.presaleId })
    if (error) {
      console.error('Presale cancel failed:', error.code)
      return presaleFailure(error)
    }
    return NextResponse.json({ ok: true }, noStore)
  } catch (error) {
    console.error('API error:', error instanceof Error ? error.message : 'unknown')
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
