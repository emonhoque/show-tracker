import { NextRequest, NextResponse } from 'next/server'
import { getActiveMember } from '@/lib/active-member.server'
import { tookPlace } from '@/lib/attendance'
import type { LifecycleStatus } from '@/lib/show-lifecycle'
import { showYear } from '@/lib/show-calendar'
import { afterAnswer } from '@/lib/after-answer'
import { evaluateAndUnlockBadges } from '@/lib/badges'
import { uuidParam } from '@/lib/api-schemas'
import { readJsonObject } from '@/lib/request-input'
import { MAX_HISTORY_BATCH } from '@/lib/history-marking'
import { signInNotChecked } from '@/lib/auth/refusal'
import { badgesAreLookedFor } from '@/lib/feature-access.server'

/**
 * Marks several past shows "Went" for the signed-in member (FT-0075, rebuilding a concert history). Each show goes through
 * the same database call and the same checks as one tap of "I went" on /api/rsvp: only past shows, only Going, only the
 * member's own answer (the identity is the session's, never the body's), and the member's own policies decide every write.
 * One show failing never stops the others; every show gets its own result. At most MAX_HISTORY_BATCH shows a request.
 */
export async function POST(request: NextRequest) {
  try {
    const { supabase, user } = await getActiveMember()
    if (!user) return signInNotChecked(supabase) ?? NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

    const body = await readJsonObject(request)
    if (!body) return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 })
    if (body.status !== 'going') return NextResponse.json({ error: 'Only Went can be marked in a batch' }, { status: 400 })
    if (!Array.isArray(body.show_ids) || body.show_ids.length === 0 || body.show_ids.length > MAX_HISTORY_BATCH) {
      return NextResponse.json({ error: `Choose between 1 and ${MAX_HISTORY_BATCH} shows` }, { status: 400 })
    }
    const ids: string[] = []
    for (const value of body.show_ids) {
      const parsed = uuidParam.safeParse(value)
      if (!parsed.success) return NextResponse.json({ error: 'Invalid show' }, { status: 400 })
      if (!ids.includes(parsed.data)) ids.push(parsed.data)
    }

    type Result = { show_id: string; ok: boolean; error?: 'not_found' | 'not_past' | 'failed'; year?: number }
    const mark = async (showId: string): Promise<Result> => {
      const { data: show, error: showError } = await supabase.from('shows').select('date_time, lifecycle_status, place:venues(time_zone)').eq('id', showId).maybeSingle<{ date_time: string; lifecycle_status: LifecycleStatus | null; place: { time_zone: string | null } | null }>()
      if (showError) return { show_id: showId, ok: false, error: 'failed' }
      if (!show) return { show_id: showId, ok: false, error: 'not_found' }
      if (!tookPlace(show)) return { show_id: showId, ok: false, error: 'not_past' }
      const { data: saved, error } = await supabase.rpc('set_my_rsvp', { p_show_id: showId, p_status: 'going' })
      if (error?.code === 'P0002') return { show_id: showId, ok: false, error: 'not_found' }
      if (error?.code === '55000') return { show_id: showId, ok: false, error: 'not_past' }
      if (error || !saved) { console.error('Database error:', error); return { show_id: showId, ok: false, error: 'failed' } }
      return { show_id: showId, ok: true, year: showYear(show.date_time, show.place?.time_zone) }
    }

    // A few at a time: polite to the database, quick enough for a stretch of history.
    const results: Result[] = new Array(ids.length)
    let next = 0
    await Promise.all(Array.from({ length: Math.min(4, ids.length) }, async () => {
      while (next < ids.length) { const index = next++; results[index] = await mark(ids[index]) }
    }))

    const years = [...new Set(results.flatMap((result) => (result.ok && result.year !== undefined ? [result.year] : [])))]
    if (years.length > 0) {
      afterAnswer('Badge evaluation (rsvp batch)', async () => { if (await badgesAreLookedFor(supabase)) await evaluateAndUnlockBadges(user.id, years, new Date(), 'rsvp') })
    }

    const response = NextResponse.json({ results: results.map((result) => ({ show_id: result.show_id, ok: result.ok, ...(result.error ? { error: result.error } : {}) })) })
    response.headers.set('Cache-Control', 'private, no-store')
    return response
  } catch (error) {
    console.error('API error:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
