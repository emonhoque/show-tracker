'use client'

import { useLayoutAdminStatus } from '@/components/account/AccountStatus'
import { useOwnProfile } from '@/lib/hooks/use-own-profile'

/**
 * Whether to draw administrator controls, in the shape `useOwnProfile<{ is_admin }>` returned before, so a page keeps its
 * loading and error handling. The root layout's answer is used when it has one (no request at all); otherwise the profile is
 * read from the server as before, with its retry and sign-in handling.
 */
export function useAdminStatus({ enabled = true }: { enabled?: boolean } = {}) {
  const known = useLayoutAdminStatus()
  const fallback = useOwnProfile<{ is_admin: boolean }>({ noCache: true, enabled: enabled && known === null })
  if (known !== null) return { profile: { is_admin: known }, loadFailed: false, retry: fallback.retry }
  return fallback
}
