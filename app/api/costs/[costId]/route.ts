import { uuidParam } from '@/lib/api-schemas'
import { NextRequest, NextResponse } from 'next/server'
import { getAuthenticatedUser } from '@/lib/supabase/server'
import { COST_CATEGORIES, leastAmount } from '@/lib/costs'
import { readJsonObject } from '@/lib/request-input'
import { signInNotChecked } from '@/lib/auth/refusal'
import { whileOn } from '@/lib/feature-gate.server'

// Expenses belong to the member and are independent of RSVP and attendance (B-43): the owner can
// edit or delete their own expense whatever their RSVP is, or without one. Ownership is the session
// user's id here and `user_id = auth.uid()` in the show_costs policies.

export const PATCH = whileOn('spending', async function (
  request: NextRequest,
  { params }: { params: Promise<{ costId: string }> }
) {
  try {
    const { supabase, user } = await getAuthenticatedUser()
    if (!user) {
      return signInNotChecked(supabase) ?? NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const parsedId = uuidParam.safeParse((await params).costId)
    if (!parsedId.success) return NextResponse.json({ error: 'Invalid cost ID' }, { status: 400 })
    const costId = parsedId.data
    const body = await readJsonObject(request)
    if (!body) return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 })
    const { category, amount_minor, note } = body

    const { data: existingCost, error: fetchError } = await supabase
      .from('show_costs')
      .select('*')
      .eq('id', costId)
      .single()

    if (fetchError || !existingCost) {
      return NextResponse.json({ error: 'Cost not found' }, { status: 404 })
    }

    if (existingCost.user_id !== user.id) {
      return NextResponse.json({ error: 'Not authorized to edit this cost' }, { status: 403 })
    }

    const updates: Record<string, unknown> = {}

    if (category !== undefined) {
      const validCategories = COST_CATEGORIES.map(c => c.value)
      if (!validCategories.includes(category)) {
        return NextResponse.json({ error: 'Invalid category' }, { status: 400 })
      }
      updates.category = category
    }

    if (amount_minor !== undefined) {
      if (typeof amount_minor !== 'number' || !Number.isInteger(amount_minor)) {
        return NextResponse.json({ error: 'Invalid amount' }, { status: 400 })
      }
      updates.amount_minor = amount_minor
    }
    // By the category it ends up with: a free ticket cannot become a free anything else.
    if (((updates.amount_minor ?? existingCost.amount_minor) as number) < leastAmount((updates.category ?? existingCost.category) as string)) {
      return NextResponse.json({ error: 'Invalid amount' }, { status: 400 })
    }

    if (note !== undefined) {
      updates.note = note ? String(note).trim().slice(0, 200) : null
    }

    if (Object.keys(updates).length === 0) {
      return NextResponse.json({ error: 'No fields to update' }, { status: 400 })
    }

    const { data, error } = await supabase
      .from('show_costs')
      .update(updates)
      .eq('id', costId)
      .select()
      .single()

    if (error) {
      console.error('Database error:', error)
      return NextResponse.json({ error: 'Could not update the expense' }, { status: 500 })
    }

    return NextResponse.json(data)
  } catch (error) {
    console.error('API error:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
})

export const DELETE = whileOn('spending', async function (
  request: NextRequest,
  { params }: { params: Promise<{ costId: string }> }
) {
  try {
    const { supabase, user } = await getAuthenticatedUser()
    if (!user) {
      return signInNotChecked(supabase) ?? NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const parsedId = uuidParam.safeParse((await params).costId)
    if (!parsedId.success) return NextResponse.json({ error: 'Invalid cost ID' }, { status: 400 })
    const costId = parsedId.data

    const { data: existingCost, error: fetchError } = await supabase
      .from('show_costs')
      .select('*')
      .eq('id', costId)
      .single()

    if (fetchError || !existingCost) {
      return NextResponse.json({ error: 'Cost not found' }, { status: 404 })
    }

    if (existingCost.user_id !== user.id) {
      return NextResponse.json({ error: 'Not authorized to delete this cost' }, { status: 403 })
    }

    const { error } = await supabase
      .from('show_costs')
      .delete()
      .eq('id', costId)

    if (error) {
      console.error('Database error:', error)
      return NextResponse.json({ error: 'Could not delete the expense' }, { status: 500 })
    }

    return NextResponse.json({ success: true })
  } catch (error) {
    console.error('API error:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
})
