import { uuidParam } from '@/lib/api-schemas'
import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { getAuthenticatedUser } from '@/lib/supabase/server'
import { memberGet } from '@/lib/supabase/member-get'
import { COST_CATEGORIES, costsAlreadySaved, MAX_AMOUNT_MINOR } from '@/lib/costs'
import { readJsonObject } from '@/lib/request-input'
import { signInNotChecked } from '@/lib/auth/refusal'

// Expenses are independent of RSVP and attendance (B-43): a member can record, read, edit and delete
// their own expenses for any show, with any RSVP or none. `user_id` is always the session user.

export const GET = memberGet(async ({ supabase, user }, request: NextRequest,
  { params }: { params: Promise<{ id: string }> }) => {
  try {
    const parsedId = uuidParam.safeParse((await params).id)
    if (!parsedId.success) return NextResponse.json({ error: 'Invalid show ID' }, { status: 400 })
    const id = parsedId.data

    const { data: costs, error } = await supabase
      .from('show_costs')
      .select('*')
      .eq('show_id', id)
      .eq('user_id', user.id)
      .order('created_at', { ascending: true })
      .order('id', { ascending: true })

    if (error) {
      console.error('Error fetching costs:', error)
      return NextResponse.json({ error: 'Could not load expenses' }, { status: 500 })
    }

    const response = NextResponse.json(costs || [])
    response.headers.set('Cache-Control', 'private, no-store')
    return response
  } catch (error) {
    console.error('API error:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
})

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { supabase, user } = await getAuthenticatedUser()
    if (!user) {
      return signInNotChecked(supabase) ?? NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const parsedId = uuidParam.safeParse((await params).id)
    if (!parsedId.success) return NextResponse.json({ error: 'Invalid show ID' }, { status: 400 })
    const showId = parsedId.data
    const body = await readJsonObject(request)
    if (!body) return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 })
    const { category, amount_minor, note } = body

    const validCategories = COST_CATEGORIES.map(c => c.value)
    if (!category || !validCategories.includes(category)) {
      return NextResponse.json({ error: 'Invalid category' }, { status: 400 })
    }

    if (!amount_minor || typeof amount_minor !== 'number' || amount_minor <= 0 || !Number.isInteger(amount_minor)) {
      return NextResponse.json({ error: 'Invalid amount' }, { status: 400 })
    }

    const { data: show, error: showError } = await supabase
      .from('shows')
      .select('id')
      .eq('id', showId)
      .single()

    if (showError || !show) {
      return NextResponse.json({ error: 'Show not found' }, { status: 404 })
    }

    const sanitizedNote = note ? String(note).trim().slice(0, 200) : null

    const { data, error } = await supabase
      .from('show_costs')
      .insert({
        show_id: showId,
        user_id: user.id,
        category,
        amount_minor,
        currency: 'USD',
        note: sanitizedNote,
      })
      .select()
      .single()

    if (error) {
      console.error('Database error:', error)
      return NextResponse.json({ error: 'Could not save the expense' }, { status: 500 })
    }

    return NextResponse.json(data, { status: 201 })
  } catch (error) {
    console.error('API error:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}

// MAINT-19A: the expense editor saves every addition, edit and removal for one show at once. The database function
// (MIG-047) runs in the member's own session, under the same owner-only grants and policies, and applies everything
// or nothing. `expected` is the list the editor loaded; if the member's expenses changed since, nothing is saved.
const category = z.enum(COST_CATEGORIES.map((c) => c.value) as [string, ...string[]])
const amount = z.number().int().min(1).max(MAX_AMOUNT_MINOR)
const note = z.string().max(500).nullable().optional().transform((value) => (value ? value.trim().slice(0, 200) || null : null))
const batchSchema = z.object({
  expected: z.array(z.object({ id: uuidParam, updated_at: z.string().min(1).max(64) })).max(500),
  inserts: z.array(z.object({ category, amount_minor: amount, note })).max(200).default([]),
  updates: z.array(z.object({ id: uuidParam, category, amount_minor: amount, note })).max(200).default([]),
  deletes: z.array(uuidParam).max(200).default([]),
}).refine((body) => body.inserts.length + body.updates.length + body.deletes.length <= 200, 'Too many changes at once')

export async function PUT(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { supabase, user } = await getAuthenticatedUser()
    if (!user) {
      return signInNotChecked(supabase) ?? NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const parsedId = uuidParam.safeParse((await params).id)
    if (!parsedId.success) return NextResponse.json({ error: 'Invalid show ID' }, { status: 400 })
    const parsed = batchSchema.safeParse(await request.json().catch(() => null))
    if (!parsed.success) {
      return NextResponse.json({ error: 'Each expense needs a category and an amount greater than zero.' }, { status: 400 })
    }
    const { expected, inserts, updates, deletes } = parsed.data

    const { data, error } = await supabase.rpc('save_show_costs', {
      p_show_id: parsedId.data,
      p_expected: expected,
      p_changes: { inserts, updates, deletes },
    })

    if (error) {
      if (error.code === 'PT409') {
        const { data: now } = await supabase.from('show_costs').select('*').eq('show_id', parsedId.data).eq('user_id', user.id)
          .order('created_at', { ascending: true }).order('id', { ascending: true })
        if (now && costsAlreadySaved(parsed.data, now)) return NextResponse.json(now, { headers: { 'Cache-Control': 'private, no-store' } })
        return NextResponse.json({
          error: 'Your expenses for this show changed somewhere else since you started editing. Reload them, then make your changes again.',
          stale: true,
        }, { status: 409 })
      }
      if (error.code === 'P0002') return NextResponse.json({ error: 'Show not found' }, { status: 404 })
      if (error.code === '42501') return NextResponse.json({ error: 'Not authorized to record expenses' }, { status: 403 })
      if (error.code === '22023') {
        return NextResponse.json({ error: 'Some changes could not be saved. Check each amount, then try again.' }, { status: 400 })
      }
      console.error('Error saving expenses:', error)
      return NextResponse.json({ error: 'Could not save your expenses' }, { status: 500 })
    }

    const response = NextResponse.json(Array.isArray(data) ? data : [])
    response.headers.set('Cache-Control', 'private, no-store')
    return response
  } catch (error) {
    console.error('API error:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
