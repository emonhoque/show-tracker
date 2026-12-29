import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { uuidParam } from '@/lib/api-schemas'
import { COST_CATEGORIES, costsAlreadySaved, MAX_AMOUNT_MINOR } from '@/lib/costs'
import { getAuthenticatedUser } from '@/lib/supabase/server'
import { memberGet } from '@/lib/supabase/member-get'
import { signInNotChecked } from '@/lib/auth/refusal'

// Festival-wide expenses (FT-0097, DEC-573, MIG-089): the signed-in member's own expenses for a whole festival (a pass, lodging,
// travel), next to the expenses of its single days. Owner-only by the database (RLS), exactly like show expenses: `user_id` is
// always the session user, no route returns another member's rows, and there is no aggregate across members. The editor saves
// one batch through public.save_festival_costs, the same contract as PUT /api/shows/[id]/costs.
type Ctx = { params: Promise<{ id: string }> }
const PRIVATE = { 'Cache-Control': 'private, no-store' }

export const GET = memberGet(async ({ supabase, user }, _request: NextRequest, { params }: Ctx) => {
  try {
    const id = uuidParam.safeParse((await params).id)
    if (!id.success) return NextResponse.json({ error: 'Invalid group ID' }, { status: 400 })

    const { data: costs, error } = await supabase
      .from('festival_costs')
      .select('*')
      .eq('series_id', id.data)
      .eq('user_id', user.id)
      .order('created_at', { ascending: true })
      .order('id', { ascending: true })
    if (error) {
      console.error('Error fetching festival costs:', error)
      return NextResponse.json({ error: 'Could not load expenses' }, { status: 500 })
    }
    return NextResponse.json(costs ?? [], { headers: PRIVATE })
  } catch (error) {
    console.error('API error:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
})

const category = z.enum(COST_CATEGORIES.map((c) => c.value) as [string, ...string[]])
const amount = z.number().int().min(1).max(MAX_AMOUNT_MINOR)
const note = z.string().max(500).nullable().optional().transform((value) => (value ? value.trim().slice(0, 200) || null : null))
const batchSchema = z.object({
  expected: z.array(z.object({ id: uuidParam, updated_at: z.string().min(1).max(64) })).max(500),
  inserts: z.array(z.object({ category, amount_minor: amount, note })).max(200).default([]),
  updates: z.array(z.object({ id: uuidParam, category, amount_minor: amount, note })).max(200).default([]),
  deletes: z.array(uuidParam).max(200).default([]),
}).refine((body) => body.inserts.length + body.updates.length + body.deletes.length <= 200, 'Too many changes at once')

export async function PUT(request: NextRequest, { params }: Ctx) {
  try {
    const { supabase, user } = await getAuthenticatedUser()
    if (!user) return signInNotChecked(supabase) ?? NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

    const id = uuidParam.safeParse((await params).id)
    if (!id.success) return NextResponse.json({ error: 'Invalid group ID' }, { status: 400 })
    const parsed = batchSchema.safeParse(await request.json().catch(() => null))
    if (!parsed.success) {
      return NextResponse.json({ error: 'Each expense needs a category and an amount greater than zero.' }, { status: 400 })
    }
    const { expected, inserts, updates, deletes } = parsed.data

    const { data, error } = await supabase.rpc('save_festival_costs', {
      p_series_id: id.data,
      p_expected: expected,
      p_changes: { inserts, updates, deletes },
    })
    if (error) {
      if (error.code === 'PT409') {
        const { data: now } = await supabase.from('festival_costs').select('*').eq('series_id', id.data).eq('user_id', user.id)
          .order('created_at', { ascending: true }).order('id', { ascending: true })
        if (now && costsAlreadySaved(parsed.data, now)) return NextResponse.json(now, { headers: PRIVATE })
        return NextResponse.json({
          error: 'Your festival expenses changed somewhere else since you started editing. Reload them, then make your changes again.',
          stale: true,
        }, { status: 409 })
      }
      if (error.code === 'P0002') return NextResponse.json({ error: 'Group not found' }, { status: 404 })
      if (error.code === '42501') return NextResponse.json({ error: 'Not authorized to record expenses' }, { status: 403 })
      if (error.code === '22023') {
        const festival = (error as { hint?: string }).hint === 'not_festival'
        return NextResponse.json({
          error: festival ? 'Festival-wide expenses can only be recorded on a festival.' : 'Some changes could not be saved. Check each amount, then try again.',
        }, { status: 400 })
      }
      console.error('Error saving festival expenses:', error)
      return NextResponse.json({ error: 'Could not save your expenses' }, { status: 500 })
    }
    return NextResponse.json(Array.isArray(data) ? data : [], { headers: PRIVATE })
  } catch (error) {
    console.error('API error:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
