import type { SupabaseClient } from '@supabase/supabase-js'

/** The member's own profile row and own preferences row, as the shell and Home need them. */
export interface OwnAccount {
  /** Null when the member has no readable profile row (SEC-041 (c)). */
  profile: {
    display_name: string | null
    avatar_url: string | null
    username: string | null
    bio: string | null
    theme_id: string | null
    appearance_mode: string | null
  } | null
  /** Null before anything was ever stored there. */
  preferences: {
    introduction_claimed_at: string | null
    account_checklist_dismissed_at: string | null
    badges_acknowledged_through: string | null
    /** The optional features the member shows or hides (lib/features.ts reads it). */
    feature_visibility: unknown
    /** Which music service and maps app come first (lib/link-services.ts reads them). */
    music_service?: unknown
    maps_service?: unknown
  } | null
}

const COLUMNS = 'display_name, avatar_url, username, bio, theme_id, appearance_mode, preferences:member_preferences(introduction_claimed_at, account_checklist_dismissed_at, badges_acknowledged_through, feature_visibility, music_service, maps_service)'

/**
 * Both rows in one call, on the member's own session: a member reads no one else's preferences under row-level security, and this
 * asks for their own row only. Throws when it cannot be read. Within a page, ask readOwnAccountOnce (lib/auth/account.ts).
 */
export async function readOwnAccount(supabase: SupabaseClient, userId: string): Promise<OwnAccount> {
  type Row = NonNullable<OwnAccount['profile']> & { preferences: OwnAccount['preferences'] }
  const { data, error } = await supabase.from('profiles').select(COLUMNS).eq('id', userId).maybeSingle().overrideTypes<Row, { merge: false }>()
  if (error) throw new Error(error.message)
  if (!data) return { profile: null, preferences: null }
  const { preferences, ...profile } = data
  return { profile, preferences: preferences ?? null }
}
