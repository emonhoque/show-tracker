import type { SupabaseClient } from '@supabase/supabase-js'

/**
 * The optional account checklist on Home (FT-0018). A short, calm list of genuinely unfinished optional profile items for
 * a member. Everything required at setup (display name, username, appearance) is deliberately absent. It never blocks
 * anything, shows no progress figure, and the member can close it for good: the closing is stored on the account
 * (member_preferences.account_checklist_dismissed_at), never in the browser. Items are derived from the profile each time,
 * so nothing is stored per item and a finished item simply disappears.
 */
export type ChecklistItemId = 'photo' | 'bio' | 'history'
export interface ChecklistItem { id: ChecklistItemId; label: string; href: string }

/** Both optional items are edited in Settings → Account. */
const ACCOUNT_SETTINGS = '/profile/settings'

/** The optional history page (V2.2, DEC-733): offered only to a member with no answer of Going yet. Never a prerequisite for anything. */
const HISTORY_PAGE = '/shows/history'

export function checklistItems(profile: { avatar_url?: string | null; bio?: string | null } | null, hasHistory = true): ChecklistItem[] {
  if (!profile) return []
  const items: ChecklistItem[] = []
  if (!profile.avatar_url) items.push({ id: 'photo', label: 'Add a profile photo', href: ACCOUNT_SETTINGS })
  if (!profile.bio?.trim()) items.push({ id: 'bio', label: 'Write a short bio', href: ACCOUNT_SETTINGS })
  if (!hasHistory) items.push({ id: 'history', label: 'Add the past shows you went to', href: HISTORY_PAGE })
  return items
}

/**
 * What Home shows: the unfinished items, or none when the member closed the checklist or has nothing left. Throws on a read
 * failure so the caller can treat it as "show nothing" (a checklist is never worth an error panel).
 */
export async function readAccountChecklist(supabase: SupabaseClient, userId: string): Promise<ChecklistItem[]> {
  const [profile, preferences, history] = await Promise.all([
    supabase.from('profiles').select('avatar_url, bio').eq('id', userId).maybeSingle(),
    supabase.from('member_preferences').select('account_checklist_dismissed_at').eq('user_id', userId).maybeSingle(),
    supabase.from('rsvps').select('show_id').eq('user_id', userId).eq('status', 'going').limit(1),
  ])
  if (profile.error) throw new Error(profile.error.message)
  if (preferences.error) throw new Error(preferences.error.message)
  if (preferences.data?.account_checklist_dismissed_at) return []
  // A failed history read is treated as "has some": the offer is optional and never worth an error.
  return checklistItems(profile.data, history.error ? true : (history.data?.length ?? 0) > 0)
}
