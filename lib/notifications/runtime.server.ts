import 'server-only'
import { createSupabaseAdminClient } from '@/lib/supabase/admin'
import { createSupabaseNotificationStore } from '@/lib/notifications/supabase-store.server'
import { createWebPushSender, readVapidConfig } from '@/lib/notifications/push.server'

/*
 * The notification job's collaborators, built from the environment: the store over the service-role client and, only when
 * VAPID is configured, the Web Push sender. Called by the cron route after CRON_SECRET is verified, and by the member's own
 * test send after an active member session is verified, never anywhere else (retained elevation: the job acts on every
 * member's notifications and a session cannot).
 */
export function notificationRuntime() {
  const config = readVapidConfig()
  return {
    store: createSupabaseNotificationStore(createSupabaseAdminClient()),
    sender: config ? createWebPushSender(config) : null,
    publicKey: config?.publicKey ?? null,
  }
}
