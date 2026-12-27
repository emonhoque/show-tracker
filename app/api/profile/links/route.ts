import { NextResponse } from 'next/server'
import { z } from 'zod'
import { getAuthenticatedUser } from '@/lib/supabase/server'
import { signInNotChecked } from '@/lib/auth/refusal'
import { isLinkService } from '@/lib/link-services'

// Saves which music service or maps app comes first for the signed-in member (FT-0286). Their own row only (owner-only by RLS), one
// choice at a time. It is read with the account by the application's frame (lib/own-account.ts), so there is no GET.

const patchSchema = z.strictObject({ kind: z.enum(['music', 'maps']), service: z.string() }).refine(({ kind, service }) => isLinkService(kind, service))

export async function PATCH(request: Request) {
  const { supabase, user } = await getAuthenticatedUser()
  if (!user) return signInNotChecked(supabase) ?? NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const parsed = patchSchema.safeParse(await request.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: 'Invalid choice.' }, { status: 400 })
  const { data, error } = await supabase.rpc('set_my_link_service', { p_kind: parsed.data.kind, p_service: parsed.data.service })
  if (error || !data) {
    console.error('Error saving a preferred service:', error)
    return NextResponse.json({ error: 'Your choice could not be saved. Try again.' }, { status: 503 })
  }
  return NextResponse.json({ service: data }, { headers: { 'Cache-Control': 'private, no-store' } })
}
