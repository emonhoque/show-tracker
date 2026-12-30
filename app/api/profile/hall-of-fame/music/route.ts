import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { getAuthenticatedUser } from '@/lib/supabase/server'
import { memberGet } from '@/lib/supabase/member-get'
import { signInNotChecked } from '@/lib/auth/refusal'
import { MUSIC_CATEGORIES } from '@/lib/hall-of-fame'
import { readMusicLink, searchMusic } from '@/lib/music-picks.server'
import { whileOn } from '@/lib/feature-gate.server'

// Finding a favorite artist, song or album (FT-0389). GET searches what the application already has. POST says what a pasted Spotify link names, to be
// looked at before it is chosen: the link is read for its identifier only, and nothing is written. Both run on the member's session.

const PRIVATE = { headers: { 'Cache-Control': 'private, no-store' } }
const searchSchema = z.object({ category: z.enum(MUSIC_CATEGORIES), q: z.string().trim().min(2).max(100) })
const linkSchema = z.strictObject({ category: z.enum(MUSIC_CATEGORIES), link: z.string().max(1000) })

export const GET = whileOn('top_picks', memberGet(async ({ supabase }, request: NextRequest) => {
  const parsed = searchSchema.safeParse(Object.fromEntries(new URL(request.url).searchParams))
  if (!parsed.success) return NextResponse.json({ error: 'Type at least two letters.' }, { status: 400 })
  try {
    return NextResponse.json(await searchMusic(supabase, parsed.data.category, parsed.data.q), PRIVATE)
  } catch (error) {
    console.error('Error in GET /api/profile/hall-of-fame/music:', error)
    return NextResponse.json({ error: 'The search did not work. Try again.' }, { status: 503 })
  }
}))

export const POST = whileOn('top_picks', async function (request: NextRequest) {
  const { supabase, user } = await getAuthenticatedUser()
  if (!user) return signInNotChecked(supabase) ?? NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const parsed = linkSchema.safeParse(await request.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: 'Paste a Spotify link.' }, { status: 400 })
  try {
    const answer = await readMusicLink(supabase, user.id, parsed.data.category, parsed.data.link)
    return answer.ok ? NextResponse.json({ entry: answer.entry }, PRIVATE) : NextResponse.json({ error: answer.error }, { status: answer.status })
  } catch (error) {
    console.error('Error in POST /api/profile/hall-of-fame/music:', error)
    return NextResponse.json({ error: 'The link could not be read. Try again.' }, { status: 503 })
  }
})
