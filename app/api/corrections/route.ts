import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { getAuthenticatedUser } from '@/lib/supabase/server'
import { reportAdminAlert } from '@/lib/admin-alerts/index.server'
import { afterAnswer } from '@/lib/after-answer'
import { signInNotChecked } from '@/lib/auth/refusal'
import { CORRECTION_KINDS, type CorrectionForm, type OwnCorrection } from '@/lib/corrections'
import { whileOn } from '@/lib/feature-gate.server'

// A member's corrections (V2.3.6, FT-0408): what can be corrected about a record (?kind=&id=), sending one, and their own list. Every rule is in the
// database, on the member's own session; nothing here changes a record.
export const dynamic = 'force-dynamic'

const reply = (body: unknown, status = 200) => NextResponse.json(body, { status, headers: { 'Cache-Control': 'private, no-store' } })
const kind = z.enum(CORRECTION_KINDS)

export async function GET(request: NextRequest) {
  try {
    const { supabase, user } = await getAuthenticatedUser()
    if (!user) return signInNotChecked(supabase) ?? reply({ error: 'Unauthorized' }, 401)
    const about = request.nextUrl.searchParams.get('kind')
    if (about === null) {
      const { data, error } = await supabase.rpc('my_corrections')
      if (error) throw error
      return reply({ corrections: data as OwnCorrection[] })
    }
    const wanted = z.object({ kind, id: z.uuid() }).safeParse({ kind: about, id: request.nextUrl.searchParams.get('id') })
    if (!wanted.success) return reply({ error: 'This record could not be found.' }, 404)
    const { data, error } = await supabase.rpc('correction_form', { p_kind: wanted.data.kind, p_id: wanted.data.id })
    if (error) throw error
    const { status, ...form } = data as { status: string } & CorrectionForm
    return status === 'ok' ? reply(form) : reply({ error: 'This record could not be found.' }, 404)
  } catch (error) {
    console.error('Error in GET /api/corrections:', (error as { code?: string })?.code ?? 'unexpected')
    return reply({ error: 'Could not load this. Try again.' }, 500)
  }
}

const text = z.string().max(700).nullish()
const body = z.object({
  kind, id: z.uuid(), topic: z.string().max(30),
  proposed: z.strictObject({ value: text, field: z.string().max(30).optional(), country: z.string().max(3).nullish(), region: z.string().max(200).nullish(), id: z.uuid().optional() }).nullish(),
  note: z.string().max(2000).nullish(), source_url: z.string().max(1000).nullish(),
}).strict()

const REFUSED: Record<string, string> = {
  same: 'This is already the current value.',
  already_yours: 'You already have a pending correction for this.',
  too_many_open: 'You have 10 pending corrections. You can send more once some are reviewed.',
  too_many_today: 'You’ve sent 20 corrections in the last 24 hours. Try again tomorrow.',
}

export const POST = whileOn('corrections', async function (request: NextRequest) {
  try {
    const { supabase, user } = await getAuthenticatedUser()
    if (!user) return signInNotChecked(supabase) ?? reply({ error: 'Unauthorized' }, 401)
    const read = body.safeParse(await request.json().catch(() => null))
    if (!read.success) return reply({ error: 'Something is missing. Check the form and try again.' }, 400)
    const wanted = read.data
    const { data, error } = await supabase.rpc('send_correction', {
      p_kind: wanted.kind, p_id: wanted.id, p_topic: wanted.topic, p_proposed: wanted.proposed ?? null, p_note: wanted.note ?? null, p_source_url: wanted.source_url ?? null,
    })
    // 22023: the sentence of the rule that refused it, written for the member.
    if (error?.code === '22023') return reply({ error: error.message }, 400)
    if (error?.code === '42501') return reply({ error: 'Your account can’t send corrections right now.' }, 403)
    if (error) throw error
    const { status, id, already_reported } = data as { status: string; id?: string; already_reported?: boolean }
    if (status === 'sent') {
      // Its kind alone: the record, the words and the member stay here.
      if (id) afterAnswer('Administrator alert', () => reportAdminAlert({ category: 'correction_requests', subject: 'requests', facts: { record: wanted.kind }, event: id }))
      return reply({ id, already_reported: already_reported === true }, 201)
    }
    if (status === 'not_found') return reply({ error: 'This record could not be found.' }, 404)
    return reply({ error: REFUSED[status] ?? 'Could not send this. Try again.' }, 409)
  } catch (error) {
    console.error('Error in POST /api/corrections:', (error as { code?: string })?.code ?? 'unexpected')
    return reply({ error: 'Could not send this. Try again.' }, 500)
  }
})
