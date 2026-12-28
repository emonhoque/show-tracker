import 'server-only'
import { cookies } from 'next/headers'
import type { SupabaseClient } from '@supabase/supabase-js'

/**
 * Whether the caller is shown the Journal (MIG-137): on for every member, a preview for an administrator who asked for it in this browser, or
 * off. The switch is on Settings, Administration, Journal, and it is off until an administrator turns it on.
 */
export type JournalAccess = 'on' | 'preview' | 'off'

/** "Preview for me", kept by this browser. It gives nobody anything: the database shows a preview to administrators only. */
export const JOURNAL_PREVIEW_COOKIE = 'st-journal-preview'
export async function wantsJournalPreview(): Promise<boolean> {
  // Outside a request (a test, a script) there is no browser that could have asked.
  try { return (await cookies()).get(JOURNAL_PREVIEW_COOKIE)?.value === '1' } catch { return false }
}

/** Read on the caller's own session. An answer that cannot be read counts as off. */
export async function readJournalAccess(db: SupabaseClient): Promise<JournalAccess> {
  try {
    const { data, error } = await db.rpc('journal_access', { p_preview: await wantsJournalPreview() })
    return !error && (data === 'on' || data === 'preview') ? data : 'off'
  } catch { return 'off' }
}
