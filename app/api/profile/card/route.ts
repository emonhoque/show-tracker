import { NextResponse } from 'next/server'
import { memberGet } from '@/lib/supabase/member-get'
import { readProfileCardSource } from '@/lib/artwork/profile-card/source.server'
import { whileOn } from '@/lib/feature-gate.server'

// What the signed-in member's profile card may show (FT-0213), read on their own session. Only their own data, and none of it about money,
// email or the Journal. The picture is drawn on their device; nothing is uploaded, stored or given a public address.
export const GET = whileOn('profile_card', memberGet(async ({ supabase, user }) => {
  try {
    return NextResponse.json(await readProfileCardSource(supabase, user.id), { headers: { 'Cache-Control': 'private, no-store' } })
  } catch (error) {
    console.error('Error in GET /api/profile/card:', error)
    return NextResponse.json({ error: 'Your profile card could not be prepared.' }, { status: 503 })
  }
}))
