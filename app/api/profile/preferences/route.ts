import { NextResponse } from 'next/server'
import { z } from 'zod'
import { getAuthenticatedUser } from '@/lib/supabase/server'
import { memberGet } from '@/lib/supabase/member-get'
import { appearanceCookie, appearanceModes, isThemeId, normalizeThemePreferences, type ThemeId } from '@/lib/theme-registry'
import { signInNotChecked } from '@/lib/auth/refusal'

const fields = 'theme_id, appearance_mode'
const patchSchema = z.strictObject({
  theme_id: z.custom<ThemeId>(isThemeId).nullable().optional(),
  appearance_mode: z.enum(appearanceModes).optional(),
}).refine((value) => value.theme_id !== undefined || value.appearance_mode !== undefined)

// The response also refreshes the account-keyed appearance cookie the server renders from (MAINT-02).
function preferencesResponse(userId: string, data: { theme_id?: unknown; appearance_mode?: unknown } | null, error: unknown) {
  if (error) return NextResponse.json({ error: 'Account preferences unavailable' }, { status: 503 })
  if (!data) return NextResponse.json({ error: 'Profile not found' }, { status: 404 })
  const preferences = normalizeThemePreferences(data)
  const response = NextResponse.json(preferences, { headers: { 'Cache-Control': 'private, no-store' } })
  const cookie = appearanceCookie(userId, preferences)
  response.cookies.set(cookie.name, cookie.value, cookie.options)
  return response
}

export const GET = memberGet(async ({ supabase, user }) => {
  const { data, error } = await supabase.from('profiles').select(fields).eq('id', user.id).maybeSingle()
  return preferencesResponse(user.id, data, error)
})

export async function PATCH(request: Request) {
  const { supabase, user } = await getAuthenticatedUser()
  if (!user) return signInNotChecked(supabase) ?? NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const patch = patchSchema.safeParse(await request.json().catch(() => null))
  if (!patch.success) return NextResponse.json({ error: 'Invalid appearance preference' }, { status: 400 })
  const { data, error } = await supabase.from('profiles')
    .update(patch.data)
    .eq('id', user.id)
    .select(fields)
    .maybeSingle()
  return preferencesResponse(user.id, data, error)
}
