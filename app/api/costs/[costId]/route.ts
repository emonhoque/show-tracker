import { uuidParam } from '@/lib/api-schemas'
import { NextRequest, NextResponse } from 'next/server'
import { getAuthenticatedUser } from '@/lib/supabase/server'
import { COST_CATEGORIES } from '@/lib/costs'

export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ costId: string }> }
) {
  try {
    const { supabase, user } = await getAuthenticatedUser()
    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const parsedId = uuidParam.safeParse((await params).costId)
    if (!parsedId.success) return NextResponse.json({ error: 'Invalid cost ID' }, { status: 400 })
    const costId = parsedId.data
    const body = await request.json()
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

    const { data: rsvp, error: rsvpError } = await supabase
      .from('rsvps')
      .select('status')
      .eq('show_id', existingCost.show_id)
      .eq('user_id', user.id)
      .single()

    if (rsvpError || !rsvp || rsvp.status !== 'going') {
      return NextResponse.json(
        { error: 'You must RSVP as "going" to edit costs for this show' },
        { status: 403 }
      )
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
      if (typeof amount_minor !== 'number' || amount_minor <= 0 || !Number.isInteger(amount_minor)) {
        return NextResponse.json({ error: 'Invalid amount' }, { status: 400 })
      }
      updates.amount_minor = amount_minor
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
      return NextResponse.json({ error: 'Failed to update cost' }, { status: 500 })
    }

    return NextResponse.json(data)
  } catch (error) {
    console.error('API error:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}

export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ costId: string }> }
) {
  try {
    const { supabase, user } = await getAuthenticatedUser()
    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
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

    const { data: rsvp, error: rsvpError } = await supabase
      .from('rsvps')
      .select('status')
      .eq('show_id', existingCost.show_id)
      .eq('user_id', user.id)
      .single()

    if (rsvpError || !rsvp || rsvp.status !== 'going') {
      return NextResponse.json(
        { error: 'You must RSVP as "going" to delete costs for this show' },
        { status: 403 }
      )
    }

    const { error } = await supabase
      .from('show_costs')
      .delete()
      .eq('id', costId)

    if (error) {
      console.error('Database error:', error)
      return NextResponse.json({ error: 'Failed to delete cost' }, { status: 500 })
    }

    return NextResponse.json({ success: true })
  } catch (error) {
    console.error('API error:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
