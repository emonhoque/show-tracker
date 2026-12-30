import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { getAuthenticatedUser } from '@/lib/supabase/server'
import { memberGet } from '@/lib/supabase/member-get'
import { signInNotChecked } from '@/lib/auth/refusal'
import { LINEUP_MAX } from '@/lib/entities'
import { HALL_OF_FAME_LIMIT } from '@/lib/hall-of-fame'
import { readHallOfFameEditor } from '@/lib/hall-of-fame.server'
import { keepMusicPicks } from '@/lib/music-picks.server'
import { whileOn } from '@/lib/feature-gate.server'

// The signed-in member's own Top Picks (FT-0389): what the editor lists, and the save. Everything runs on the member's session. The
// database checks every choice again on save (public.set_my_hall_of_fame: only shows the member attended, sets they saw, festivals of
// that group, music that is there, or a choice they already had) and refuses to write over a list that changed meanwhile, so nothing this route
// is sent can name a show from someone else's history. A list the save does not name stays: a page from before the music lists sends three.

const PRIVATE = { headers: { 'Cache-Control': 'private, no-store' } }
const id = z.uuid()
const list = <T extends z.ZodType>(item: T) => z.array(item).max(HALL_OF_FAME_LIMIT)
const spotify = z.strictObject({ spotify: z.string().regex(/^[A-Za-z0-9]{22}$/) })
const reference = z.strictObject({ music: id })
const choicesSchema = z.strictObject({
  concerts: list(z.strictObject({ show: id })),
  sets: list(z.strictObject({ show: id, entries: z.array(id).min(1).max(LINEUP_MAX) })),
  festivals: list(z.strictObject({ series: id, show: id })),
  artists: list(z.union([z.strictObject({ artist: id }), reference, spotify])),
  songs: list(z.union([reference, spotify])),
  albums: list(z.union([z.strictObject({ release: id }), reference, spotify])),
}).partial()
// `stored` is what the editor was opened with, sent back as it came; the database compares it and uses it for nothing else.
const putSchema = z.strictObject({ choices: choicesSchema, stored: z.record(z.string(), z.unknown()) })

export const GET = whileOn('top_picks', memberGet(async ({ supabase, user }) => {
  try {
    return NextResponse.json(await readHallOfFameEditor(supabase, user.id), PRIVATE)
  } catch (error) {
    console.error('Error in GET /api/profile/hall-of-fame:', error)
    return NextResponse.json({ error: 'Your Top Picks could not be loaded.' }, { status: 503 })
  }
}))

export const PUT = whileOn('top_picks', async function (request: NextRequest) {
  const { supabase, user } = await getAuthenticatedUser()
  if (!user) return signInNotChecked(supabase) ?? NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const parsed = putSchema.safeParse(await request.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: 'Choose up to three of each.' }, { status: 400 })
  let choices
  try {
    const kept = await keepMusicPicks(supabase, user.id, parsed.data.choices)
    if (!kept.ok) return NextResponse.json({ error: `${kept.error} Nothing was saved.` }, { status: kept.status })
    choices = kept.choices
  } catch (error) {
    console.error('Error keeping the chosen music:', error)
    return NextResponse.json({ error: 'Your Top Picks could not be saved. Try again.' }, { status: 503 })
  }
  const { error } = await supabase.rpc('set_my_hall_of_fame', { p_value: choices, p_expected: parsed.data.stored })
  if (error) {
    if (error.code === 'PT409') return NextResponse.json({ error: 'Your Top Picks were changed on another page or device. This is how they are now.', reason: 'changed' }, { status: 409 })
    if (error.code === 'P0002') return NextResponse.json({ error: 'One of your choices is no longer there. Look again and save.', reason: 'history' }, { status: 409 })
    if (error.code === '22023') return NextResponse.json({ error: 'Choose up to three of each, each once.' }, { status: 400 })
    if (error.code === '42501') return NextResponse.json({ error: 'Only members have Top Picks.' }, { status: 403 })
    console.error('Error saving the Top Picks:', error)
    return NextResponse.json({ error: 'Your Top Picks could not be saved. Try again.' }, { status: 503 })
  }
  return NextResponse.json({ saved: true }, PRIVATE)
})
