import { NextResponse } from 'next/server'
import { getAuthenticatedUser } from '@/lib/supabase/server'
import { createSupabaseAdminClient } from '@/lib/supabase/admin'

/**
 * Returns the signed-in member's own profile, verified by the session
 * (never a caller-supplied id). Used by client components as the
 * replacement for the old localStorage identity gate (P1-APP-10).
 */
export async function GET() {
  try {
    const { supabase, user } = await getAuthenticatedUser()
    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const { data: profile, error } = await supabase
      .from('profiles')
      .select('id, display_name, avatar_url')
      .eq('id', user.id)
      .single()

    if (error || !profile) {
      console.error('Database error:', error)
      return NextResponse.json({ error: 'Profile not found' }, { status: 404 })
    }

    // app_admins is service-role-only (no authenticated grant), so the admin
    // check runs here, after the session is already verified above.
    const admin = createSupabaseAdminClient()
    const { data: adminRow } = await admin
      .from('app_admins')
      .select('user_id')
      .eq('user_id', user.id)
      .maybeSingle()

    const response = NextResponse.json({
      id: profile.id,
      display_name: profile.display_name,
      avatar_url: profile.avatar_url,
      is_admin: !!adminRow,
    })
    response.headers.set('Cache-Control', 'private, no-store')
    return response
  } catch (error) {
    console.error('API error:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
