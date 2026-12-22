import { NextResponse } from 'next/server'
import { getAuthenticatedUser } from '@/lib/supabase/server'

// The member closed the Explore entry on Home for good (WS-K). Kept on the account, never in the browser; closing twice changes nothing.
export const dynamic = 'force-dynamic'

export async function POST() {
  try {
    const { supabase, user } = await getAuthenticatedUser()
    if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    const { error } = await supabase.from('explore_home_dismissal').upsert({ dismissed_at: new Date().toISOString() }, { onConflict: 'user_id', ignoreDuplicates: true })
    if (error) throw error
    return NextResponse.json({ dismissed: true })
  } catch (error) {
    console.error('Error in POST /api/explore/dismiss:', (error as { code?: string })?.code ?? 'unexpected')
    return NextResponse.json({ error: 'Could not save that' }, { status: 500 })
  }
}
