import 'server-only'
import { NextResponse } from 'next/server'
import type { SupabaseClient } from '@supabase/supabase-js'
import { requireAdmin } from '@/lib/admin'
import { getAuthenticatedUser } from '@/lib/supabase/server'

// MAINT-18: the administrator gate for the Artist Management and Group Management routes. Administrator status is
// checked on the server (session, then app_admins through the retained admin client), never from a hidden control.
// The work itself then runs on the administrator's OWN session client, so row-level security and the column grants
// apply exactly as they do for that person elsewhere. Nothing here uses the service role for the write.

export const adminReply = (body: unknown, status = 200) =>
  NextResponse.json(body, { status, headers: { 'Cache-Control': 'private, no-store' } })

export async function adminSession(): Promise<{ ok: true; supabase: SupabaseClient; userId: string } | { ok: false; response: NextResponse }> {
  const admin = await requireAdmin()
  if (!admin.ok) return { ok: false, response: adminReply(await admin.response.json(), admin.response.status) }
  const { supabase, user } = await getAuthenticatedUser()
  if (!user || user.id !== admin.userId) return { ok: false, response: adminReply({ error: 'Unauthorized' }, 401) }
  return { ok: true, supabase, userId: user.id }
}
