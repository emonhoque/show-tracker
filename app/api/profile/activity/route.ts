import { signInNotChecked } from '@/lib/auth/refusal'
import { getAuthenticatedUser } from '@/lib/supabase/server'

const headers = { 'Cache-Control': 'private, no-store' }

/** POST /api/profile/activity (FT-0416): the signed-in member is using Show Tracker now. It takes nothing: the database knows who and when, and writes at most once in 15 minutes. */
export async function POST() {
  const { supabase, user } = await getAuthenticatedUser()
  if (!user) return signInNotChecked(supabase) ?? Response.json({ error: 'Unauthorized' }, { status: 401, headers })
  const { error } = await supabase.rpc('note_my_activity')
  if (error) {
    console.error('Error noting the last activity:', error.code ?? 'unexpected')
    return Response.json({ error: 'Not saved' }, { status: 503, headers })
  }
  return new Response(null, { status: 204, headers })
}
