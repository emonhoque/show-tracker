import { NextResponse } from 'next/server'
import { z } from 'zod'
import { getAuthenticatedUser } from '@/lib/supabase/server'
import { appearanceModes, isThemeId, normalizeThemePreferences, type ThemeId } from '@/lib/theme-registry'

const fields = 'theme_id, appearance_mode'
const patchSchema = z.strictObject({
  theme_id: z.custom<ThemeId>(isThemeId).nullable().optional(),
  appearance_mode: z.enum(appearanceModes).optional(),
}).refine((value) => value.theme_id !== undefined || value.appearance_mode !== undefined)

function preferencesResponse(data: { theme_id?: unknown; appearance_mode?: unknown } | null, error: unknown) {
  if (error) return NextResponse.json({ error: 'Account preferences unavailable' }, { status: 503 })
  if (!data) return NextResponse.json({ error: 'Profile not found' }, { status: 404 })
  return NextResponse.json(normalizeThemePreferences(data), {
    headers: { 'Cache-Control': 'private, no-store' },
  })
}

export async function GET() {
  const { supabase, user } = await getAuthenticatedUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const { data, error } = await supabase.from('profiles').select(fields).eq('id', user.id).maybeSingle()
  return preferencesResponse(data, error)
}

export async function PATCH(request: Request) {
  const { supabase, user } = await getAuthenticatedUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const patch = patchSchema.safeParse(await request.json().catch(() => null))
  if (!patch.success) return NextResponse.json({ error: 'Invalid appearance preference' }, { status: 400 })
  const { data, error } = await supabase.from('profiles')
    .update(patch.data)
    .eq('id', user.id)
    .select(fields)
    .maybeSingle()
  return preferencesResponse(data, error)
}
