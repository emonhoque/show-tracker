import 'server-only'
import { cookies } from 'next/headers'
import type { SupabaseClient } from '@supabase/supabase-js'

/**
 * Whether the caller is shown Studio: on for every member, a preview for an administrator who asked for it in this browser, or off. The switch
 * is on Settings, Administration, Studio. The Journal has its own, and neither turns the other on or off.
 */
export type StudioAccess = 'on' | 'preview' | 'off'

/** "Preview for me", kept by this browser. It gives nobody anything: the database shows a preview to administrators only. */
export const STUDIO_PREVIEW_COOKIE = 'st-studio-preview'
export async function wantsStudioPreview(): Promise<boolean> {
  // Outside a request (a test, a script) there is no browser that could have asked.
  try { return (await cookies()).get(STUDIO_PREVIEW_COOKIE)?.value === '1' } catch { return false }
}

/** Read on the caller's own session. An answer that cannot be read counts as off. */
export async function readStudioAccess(db: SupabaseClient): Promise<StudioAccess> {
  try {
    const { data, error } = await db.rpc('studio_access', { p_preview: await wantsStudioPreview() })
    return !error && (data === 'on' || data === 'preview') ? data : 'off'
  } catch { return 'off' }
}
