import { uuidParam } from '@/lib/api-schemas'
import { NextRequest, NextResponse } from 'next/server'
import { getAuthenticatedUser } from '@/lib/supabase/server'
import { COST_CATEGORIES } from '@/lib/costs'

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { supabase, user } = await getAuthenticatedUser()
    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const parsedId = uuidParam.safeParse((await params).id)
    if (!parsedId.success) return NextResponse.json({ error: 'Invalid show ID' }, { status: 400 })
    const id = parsedId.data

    const { data: costs, error } = await supabase
      .from('show_costs')
      .select('*')
      .eq('show_id', id)
      .eq('user_id', user.id)
      .order('created_at', { ascending: true })

    if (error) {
      console.error('Error fetching costs:', error)
      return NextResponse.json({ error: 'Failed to fetch costs' }, { status: 500 })
    }

    const response = NextResponse.json(costs || [])
    response.headers.set('Cache-Control', 'private, no-store')
    return response
  } catch (error) {
    console.error('API error:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { supabase, user } = await getAuthenticatedUser()
    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const parsedId = uuidParam.safeParse((await params).id)
    if (!parsedId.success) return NextResponse.json({ error: 'Invalid show ID' }, { status: 400 })
    const showId = parsedId.data
    const body = await request.json()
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

    const { data: rsvp, error: rsvpError } = await supabase
      .from('rsvps')
      .select('status')
      .eq('show_id', showId)
      .eq('user_id', user.id)
      .single()

    if (rsvpError || !rsvp || rsvp.status !== 'going') {
      return NextResponse.json(
        { error: 'You must RSVP as "going" to add costs for this show' },
        { status: 403 }
      )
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
      return NextResponse.json({ error: 'Failed to save cost' }, { status: 500 })
    }

    return NextResponse.json(data, { status: 201 })
  } catch (error) {
    console.error('API error:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
