import type { SupabaseClient } from '@supabase/supabase-js'
import type { FestivalBranding } from '@/lib/companion/festival-info-items'
import { stageColorsOf } from '@/lib/companion/stage-colors'

/*
 * One festival's look (FT-0174; logo, banner and stage colours MIG-145), read the same way by Festival Mode and the group
 * page. A database without MIG-145 yet (42703, an unknown column) still gives its accent, so the application can go out before the
 * migration without losing the colour; any other failure is reported to the caller, which keeps working without branding.
 */
export const BRANDING_COLUMNS = 'accent, logo_url, banner_url, stage_colors'

export async function readFestivalBranding(supabase: SupabaseClient, seriesId: string): Promise<{ data: FestivalBranding | null; error: { code?: string; message: string } | null }> {
  const full = await supabase.from('festival_branding').select(BRANDING_COLUMNS).eq('series_id', seriesId).maybeSingle()
  if (full.error?.code === '42703') {
    const accentOnly = await supabase.from('festival_branding').select('accent').eq('series_id', seriesId).maybeSingle()
    return { data: accentOnly.data ? { accent: (accentOnly.data as { accent: string | null }).accent ?? null } : null, error: accentOnly.error }
  }
  if (full.error || !full.data) return { data: null, error: full.error }
  const row = full.data as { accent: string | null; logo_url: string | null; banner_url: string | null; stage_colors: unknown }
  return { data: { accent: row.accent ?? null, logo_url: row.logo_url ?? null, banner_url: row.banner_url ?? null, stage_colors: stageColorsOf(row.stage_colors) }, error: null }
}
