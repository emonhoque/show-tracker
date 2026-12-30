import { NextRequest, NextResponse } from 'next/server'
import { uuidParam } from '@/lib/api-schemas'
import { memberGet } from '@/lib/supabase/member-get'
import { editionOf, passRecorded, type TicketPriceQuestion } from '@/lib/ticket-price'
import { whileOn } from '@/lib/feature-gate.server'

// Whether to ask the signed-in member what their ticket for this show cost (FT-0062), and where the answer goes. A festival is one pass, kept
// with the festival; it may have been recorded with one of its days. Read-only, from the member's own session: row-level security and the
// owner filter leave only their own expenses, and no amount is returned.
const PRIVATE = { headers: { 'Cache-Control': 'private, no-store' } }
const COST = 'id, category, created_at, updated_at'
type Group = { id: string; name: string; type: string | null; days: Array<{ id: string; date_time: string }> }

export const GET = whileOn('spending', memberGet(async ({ supabase, user }, _request: NextRequest, { params }: { params: Promise<{ id: string }> }) => {
  const id = uuidParam.safeParse((await params).id)
  if (!id.success) return NextResponse.json({ error: 'Invalid show ID' }, { status: 400 })
  const failed = (what: string, code?: string) => {
    console.error(`Ticket price question: ${what} could not be read:`, code ?? 'unknown')
    return NextResponse.json({ error: 'Could not read your expenses' }, { status: 500 })
  }

  const { data: show, error } = await supabase.from('shows')
    .select('id, title, group:show_series(id, name, type, days:shows(id, date_time))').eq('id', id.data).maybeSingle()
  if (error) return failed('the show', error.code)
  if (!show) return NextResponse.json({ error: 'Show not found' }, { status: 404 })

  const group = show.group as unknown as Group | null
  const festival = group?.type === 'festival' ? group : null
  const edition = festival ? editionOf(show.id, festival.days) : { dayIds: [show.id as string], since: null }
  const [days, whole] = await Promise.all([
    supabase.from('show_costs').select(COST).eq('user_id', user.id).in('show_id', edition.dayIds),
    festival ? supabase.from('festival_costs').select(COST).eq('user_id', user.id).eq('series_id', festival.id) : { data: [], error: null },
  ])
  if (days.error || whole.error) return failed('the expenses', (days.error ?? whole.error)?.code)

  const recorded = passRecorded(whole.data ?? [], days.data ?? [], edition.since)
  const question: TicketPriceQuestion | null = recorded ? null : festival
    ? { endpoint: `/api/series/${festival.id}/costs`, name: festival.name, festival: true, costs: whole.data ?? [] }
    : { endpoint: `/api/shows/${show.id}/costs`, name: show.title, festival: false, costs: days.data ?? [] }
  return NextResponse.json({ question }, PRIVATE)
}))
