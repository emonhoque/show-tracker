import type { User } from '@supabase/supabase-js'
import { safeNextPath } from '@/lib/auth/redirect'

export function profileSetupDestination(user: User, next: string): string {
  const destination = safeNextPath(next)
  if (user.user_metadata.profile_setup_complete === true) return destination
  return '/auth/setup-profile?' + new URLSearchParams({ next: destination })
}
