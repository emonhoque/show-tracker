import type { SupabaseClient } from '@supabase/supabase-js'
import { categoryDefinition } from '@/lib/notifications/categories'
import { categoryWanted } from '@/lib/notifications/preferences'
import { dedupKey, checkRequest, type NotificationRequest } from '@/lib/notifications/request'
import { achievementContent } from '@/lib/notifications/templates'

/*
 * Consumer: an achievement unlock. The unlock toast already tells the member once, on screen (MAINT-12, claim_badge_notifications
 * delivers each award exactly once across devices); this keeps a record in the Notification Center so a member who looked away
 * can still see what they earned. It runs under the member's own session and writes only that member's own row (the table's
 * insert policy allows exactly this category and kind), so it needs no elevated privilege. The dedup key is the award, so a
 * repeat claim never adds a second entry. Failure is silent: the celebration and the award are what matter.
 *
 * Push for achievements is off by default; a member who turns it on gets it from the scheduled job, like every other push.
 */

export interface UnlockedItem { id: string; name: string; accomplishment: string }

export async function recordAchievementNotifications(supabase: SupabaseClient, userId: string, items: readonly UnlockedItem[]): Promise<void> {
  if (!items.length) return
  try {
    const { data, error } = await supabase.from('notification_preferences').select('in_app, push').eq('user_id', userId).eq('category', 'achievements').maybeSingle()
    if (error) return
    const defaults = categoryDefinition('achievements').defaults
    const choice = data ? { inApp: data.in_app as boolean, push: data.push as boolean } : defaults
    if (!categoryWanted(choice)) return
    for (const item of items) {
      const request: NotificationRequest = {
        // The award's key is the first part of its id: the Badges page opens on that achievement.
        userId, category: 'achievements', kind: 'achievement.unlocked', url: `/profile/badges?achievement=${encodeURIComponent(item.id.split('|')[0])}`, dedupKey: dedupKey('achievement', item.id),
        ...achievementContent(item),
      }
      const checked = checkRequest(request)
      if (!checked.ok) continue
      const { value } = checked
      // A repeat (unique member and dedup key, 23505) is the expected no-op; anything else is not worth failing the unlock for.
      await supabase.from('notifications').insert({
        user_id: userId, category: value.category, kind: value.kind, title: value.title, body: value.body, url: value.url, reason: value.reason,
        topic: null, dedup_key: value.dedupKey, in_app: choice.inApp,
      })
    }
  } catch {
    // Never fail an unlock claim because its record could not be kept.
  }
}
