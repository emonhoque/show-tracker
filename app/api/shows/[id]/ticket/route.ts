import { NextRequest, NextResponse } from 'next/server'
import { uuidParam } from '@/lib/api-schemas'
import { getAuthenticatedUser } from '@/lib/supabase/server'
import { myTicketFrom, type MyTicket } from '@/lib/tickets'
import { ticketEditSchema, ticketQuestionSchema } from '@/lib/ticket-schemas'
import { signInNotChecked } from '@/lib/auth/refusal'

/*
 * The signed-in member's own ticket record for one show (Phase 4A). Identity is the session; the show id is the
 * only client-supplied key. Everything runs on the member's own client, so the database policies (RLS) are the
 * authorization: no service-role client, no member id from the request, and other members' private rows are
 * unreachable here as they are through the Data API. Provider keys are checked against the registry and
 * nothing the client sends is ever fetched or followed by the server.
 *
 * PUT  { status, providerOverride, accessMethod }  full manual replacement (null clears a field)
 * POST { answer: 'yes' | 'not_yet' | 'dismiss' }    the one-time "Have you secured your ticket?" question
 */

type Db = Awaited<ReturnType<typeof getAuthenticatedUser>>['supabase']

async function currentTicket(supabase: Db, showId: string, userId: string): Promise<MyTicket> {
  const [status, details] = await Promise.all([
    supabase.from('show_ticket_status').select('user_id, status').eq('show_id', showId).eq('user_id', userId),
    supabase.from('show_ticket_private').select('question_state, provider_override, access_method')
      .eq('show_id', showId).eq('user_id', userId),
  ])
  if (status.error || details.error) throw new Error('Failed to read ticket')
  return myTicketFrom(status.data, details.data, userId)
}

function failure(error: { code?: string } | null) {
  // 23503: the show does not exist. 42501: not a member (row-level security).
  if (error?.code === '23503') return NextResponse.json({ error: 'Show not found' }, { status: 404 })
  if (error?.code === '42501') return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  return NextResponse.json({ error: 'Could not save ticket status' }, { status: 500 })
}

async function context(request: NextRequest, params: Promise<{ id: string }>) {
  const { supabase, user } = await getAuthenticatedUser()
  if (!user) return { response: signInNotChecked(supabase) ?? NextResponse.json({ error: 'Unauthorized' }, { status: 401 }) } as const
  const showId = uuidParam.safeParse((await params).id)
  if (!showId.success) return { response: NextResponse.json({ error: 'Invalid show ID' }, { status: 400 }) } as const
  let body: unknown
  try {
    body = await request.json()
  } catch {
    return { response: NextResponse.json({ error: 'Invalid request' }, { status: 400 }) } as const
  }
  return { supabase, user, showId: showId.data, body } as const
}

const noStore = { headers: { 'Cache-Control': 'private, no-store' } }

export async function PUT(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const ctx = await context(request, params)
    if ('response' in ctx) return ctx.response
    const parsed = ticketEditSchema.safeParse(ctx.body)
    if (!parsed.success) return NextResponse.json({ error: 'Invalid ticket details' }, { status: 400 })

    const { error } = await ctx.supabase.rpc('save_my_ticket', {
      p_show_id: ctx.showId,
      p_status: parsed.data.status,
      p_provider: parsed.data.providerOverride,
      p_access: parsed.data.accessMethod,
    })
    if (error) {
      console.error('Ticket save failed:', error.code)
      return failure(error)
    }
    return NextResponse.json({ ticket: await currentTicket(ctx.supabase, ctx.showId, ctx.user.id) }, noStore)
  } catch (error) {
    console.error('API error:', error instanceof Error ? error.message : 'unknown')
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}

export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const ctx = await context(request, params)
    if ('response' in ctx) return ctx.response
    const parsed = ticketQuestionSchema.safeParse(ctx.body)
    if (!parsed.success) return NextResponse.json({ error: 'Invalid answer' }, { status: 400 })
    const { answer } = parsed.data

    if (answer === 'dismiss') {
      // Records the dismissal only; no ticket status is created. A new member gets a 'dismissed' row; an existing
      // 'answered' or 'dismissed' row is left exactly as it is. A row that an explicit Not Going reopened (DEC-129)
      // is still unresolved after the insert, so it alone moves to 'dismissed', keeping its private details.
      const { error } = await ctx.supabase.from('show_ticket_private')
        .upsert({ show_id: ctx.showId, user_id: ctx.user.id, question_state: 'dismissed' },
          { onConflict: 'show_id,user_id', ignoreDuplicates: true })
      if (error) {
        console.error('Ticket dismissal failed:', error.code)
        return failure(error)
      }
      if (!(await currentTicket(ctx.supabase, ctx.showId, ctx.user.id)).questionResolved) {
        const reopened = await ctx.supabase.from('show_ticket_private')
          .update({ question_state: 'dismissed', updated_at: new Date().toISOString() })
          .eq('show_id', ctx.showId).eq('user_id', ctx.user.id).eq('question_state', 'reopened')
        if (reopened.error) {
          console.error('Ticket dismissal failed:', reopened.error.code)
          return failure(reopened.error)
        }
      }
    } else {
      // Keeps any private provider or access method the member already set (a late answer from another
      // device must not wipe them); only the status changes.
      const existing = await currentTicket(ctx.supabase, ctx.showId, ctx.user.id)
      const { error } = await ctx.supabase.rpc('save_my_ticket', {
        p_show_id: ctx.showId,
        p_status: answer === 'yes' ? 'secured' : 'not_yet',
        p_provider: existing.providerOverride,
        p_access: existing.accessMethod,
      })
      if (error) {
        console.error('Ticket answer failed:', error.code)
        return failure(error)
      }
    }
    return NextResponse.json({ ticket: await currentTicket(ctx.supabase, ctx.showId, ctx.user.id) }, noStore)
  } catch (error) {
    console.error('API error:', error instanceof Error ? error.message : 'unknown')
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
