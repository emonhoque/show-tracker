import 'server-only'
import { NextResponse } from 'next/server'
import type { SupabaseClient } from '@supabase/supabase-js'
import { requireAdmin } from '@/lib/admin'
import { getAuthenticatedUser } from '@/lib/supabase/server'
import { signInNotChecked } from '@/lib/auth/refusal'

// Shared by the MAINT-17 import routes. Every route checks administrator status here (session, then app_admins), and
// the database functions check it again from the verified token. All responses are private and uncacheable.

export const reply = (body: unknown, status = 200) =>
  NextResponse.json(body, { status, headers: { 'Cache-Control': 'private, no-store' } })

/** The administrator's own session client, or the refusal to return. */
export async function importAdminSession(): Promise<{ ok: true; supabase: SupabaseClient; userId: string } | { ok: false; response: NextResponse }> {
  const admin = await requireAdmin()
  if (!admin.ok) return { ok: false, response: reply(await admin.response.json(), admin.response.status) }
  const { supabase, user } = await getAuthenticatedUser()
  if (!user || user.id !== admin.userId) return { ok: false, response: signInNotChecked(supabase) ?? reply({ error: 'Unauthorized' }, 401) }
  return { ok: true, supabase, userId: user.id }
}

export const OPERATION_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/

/** Messages for database refusals of the import functions; the functions' own messages are written for people. */
export function importDatabaseError(error: { code?: string; message?: string }): { status: number; error: string } {
  if (error.message === 'presale_too_soon') return { status: 409, error: 'A presale of this import starts too soon by now. Take it out and import again. Nothing was imported.' }
  switch (error.code) {
    case '42501': return { status: 403, error: 'Forbidden' }
    case 'P0002': return { status: 404, error: error.message ?? 'Import not found.' }
    case 'PT409': return { status: 409, error: error.message ?? 'The import conflicts with existing shows.' }
    case '23503': return { status: 409, error: error.message ?? 'Something chosen for this import no longer exists.' }
    case '23505': return { status: 409, error: 'Something in this import already exists (for example an artist with the same Spotify ID). Review the import again.' }
    case '22023': case '23514': case '22P02': case '23502':
      return { status: 400, error: error.message && error.code === '22023' ? error.message : 'A value in this import is not allowed.' }
    case 'PGRST202': return { status: 503, error: 'The importer is not available yet: its database update has not been applied.' }
    default: return { status: 500, error: 'The import could not be completed.' }
  }
}
