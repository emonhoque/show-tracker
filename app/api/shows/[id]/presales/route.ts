import { NextRequest, NextResponse } from 'next/server'
import { uuidParam } from '@/lib/api-schemas'
import { demoRestriction } from '@/lib/demo/restrictions'
import { presaleFailure } from '@/lib/presale-api'
import { presaleSchema } from '@/lib/presale-schemas'
import { presaleInstant, type ShowPresale } from '@/lib/presales'
import { getAuthenticatedUser } from '@/lib/supabase/server'
import { memberGet } from '@/lib/supabase/member-get'
import { signInNotChecked } from '@/lib/auth/refusal'
import { createRequest, madeBefore, once } from '@/lib/create-once.server'

/*
 * A show's presales (FT-0314). Identity is the session and every write is one database function that checks
 * membership itself and lets only a presale's creator or an administrator change it, so there is no service-role
 * client here and no member id from the request. The server never contacts Discord: the database function schedules
 * the announcement and the reminder, and the bot (a separate service) claims and delivers them.
 *
 * GET   the show's presales with the state of each reminder
 * POST  { type, startsLocal, timeZone, provider, link?, code?, codeIsShareable? }  add a presale
 */

const noStore = { headers: { 'Cache-Control': 'private, no-store' } }

export const GET = memberGet(async ({ supabase }, _request: NextRequest, { params }: { params: Promise<{ id: string }> }) => {
  try {
    const showId = uuidParam.safeParse((await params).id)
    if (!showId.success) return NextResponse.json({ error: 'Invalid show ID' }, { status: 400 })

    const { data, error } = await supabase.rpc('list_show_presales', { p_show_id: showId.data })
    if (error) {
      console.error('Presale list failed:', error.code)
      return presaleFailure(error)
    }
    return NextResponse.json({ presales: (data ?? []) as ShowPresale[] }, noStore)
  } catch (error) {
    console.error('API error:', error instanceof Error ? error.message : 'unknown')
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
})

export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { supabase, user } = await getAuthenticatedUser()
    if (!user) return signInNotChecked(supabase) ?? NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    const restricted = demoRestriction('presaleReminder') // Demo Mode: no reminder is ever delivered
    if (restricted) return restricted
    const showId = uuidParam.safeParse((await params).id)
    if (!showId.success) return NextResponse.json({ error: 'Invalid show ID' }, { status: 400 })

    let body: unknown
    try {
      body = await request.json()
    } catch {
      return NextResponse.json({ error: 'Invalid request' }, { status: 400 })
    }
    const parsed = presaleSchema.safeParse(body)
    if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0]?.message ?? 'Invalid presale details' }, { status: 400 })
    const startsAt = presaleInstant(parsed.data.startsLocal, parsed.data.timeZone)
    if (!startsAt) return NextResponse.json({ error: 'That date and time does not exist in the chosen time zone' }, { status: 400 })

    const create = createRequest(request, user.id)
    const { error } = await once(supabase.rpc('save_show_presale', {
      p_show_id: showId.data,
      p_presale_id: null,
      p_type: parsed.data.type,
      p_starts_at: startsAt.toISOString(),
      p_time_zone: parsed.data.timeZone,
      p_provider: parsed.data.provider,
      p_link: parsed.data.link,
      p_code: parsed.data.code,
    }), create)
    if (error && !madeBefore('presales', error, create)) {
      console.error('Presale save failed:', error.code)
      return presaleFailure(error)
    }
    return NextResponse.json({ ok: true }, { status: 201, ...noStore })
  } catch (error) {
    console.error('API error:', error instanceof Error ? error.message : 'unknown')
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
