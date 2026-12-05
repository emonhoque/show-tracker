import type { SupabaseClient } from '@supabase/supabase-js'
import { normalizeThemePreferences, type ThemePreferences } from '@/lib/theme-registry'

/**
 * Reads the signed-in member's own appearance preferences (RLS: own row only).
 * Returns null when the profile row is missing or the read fails, so callers fall back to the
 * application default instead of caching a guess.
 */
export async function fetchAppearancePreferences(supabase: SupabaseClient, userId: string): Promise<ThemePreferences | null> {
  const { data, error } = await supabase
    .from('profiles')
    .select('theme_id, appearance_mode')
    .eq('id', userId)
    .maybeSingle()
  if (error || !data) return null
  return normalizeThemePreferences(data)
}
