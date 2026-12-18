import 'server-only'
import { isDemoMode } from '@/lib/supabase/project-guard'
import { SCHEDULER_SETTING } from '@/lib/notifications/availability'

/** Whether members are told the scheduled notifications run (see availability.ts). Always false in Demo Mode. */
export function scheduledNotificationsActive(env: Record<string, string | undefined> = process.env): boolean {
  if (isDemoMode()) return false
  return env[SCHEDULER_SETTING]?.trim() === '1'
}
