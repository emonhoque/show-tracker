import { NextResponse } from 'next/server'
import { z } from 'zod'
import { getAuthenticatedUser } from '@/lib/supabase/server'
import { signInNotChecked } from '@/lib/auth/refusal'

// The member takes back one of their own open corrections (V2.3.6, FT-0408).
const reply = (body: unknown, status = 200) => NextResponse.json(body, { status, headers: { 'Cache-Control': 'private, no-store' } })

export async function DELETE(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { supabase, user } = await getAuthenticatedUser()
    if (!user) return signInNotChecked(supabase) ?? reply({ error: 'Unauthorized' }, 401)
    const id = z.uuid().safeParse((await params).id)
    if (!id.success) return reply({ error: 'This correction could not be found.' }, 404)
    const { data, error } = await supabase.rpc('withdraw_correction', { p_id: id.data })
    if (error?.code === '42501') return reply({ error: 'Your account cannot change corrections at the moment.' }, 403)
    if (error) throw error
    const { status } = data as { status: string }
    if (status === 'withdrawn') return reply({ status })
    return status === 'answered' ? reply({ error: 'It was answered in the meantime.' }, 409) : reply({ error: 'This correction could not be found.' }, 404)
  } catch (error) {
    console.error('Error in DELETE /api/corrections/[id]:', (error as { code?: string })?.code ?? 'unexpected')
    return reply({ error: 'Could not be withdrawn. Try again.' }, 500)
  }
}
