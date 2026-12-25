import type { SupabaseClient } from '@supabase/supabase-js'
import { normalizeThemePreferences, type ThemePreferences } from '@/lib/theme-registry'

/** Every page waits for this read when its cookie is missing: a database that does not answer (the client tries again for up to 7 s) holds none back longer. */
const PATIENCE_MS = 2500

/**
 * Reads the signed-in member's own appearance preferences (RLS: own row only).
 * Returns null when the profile row is missing or the read fails or takes too long, so callers fall back to the
 * application default instead of caching a guess.
 */
export async function fetchAppearancePreferences(supabase: SupabaseClient, userId: string): Promise<ThemePreferences | null> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const late = new Promise<null>((resolve) => { timer = setTimeout(resolve, PATIENCE_MS, null) })
  const read = (async () => {
    const { data, error } = await supabase
      .from('profiles')
      .select('theme_id, appearance_mode')
      .eq('id', userId)
      .maybeSingle()
    return error || !data ? null : normalizeThemePreferences(data)
  })()
  try {
    return await Promise.race([read, late])
  } finally {
    clearTimeout(timer)
  }
}
