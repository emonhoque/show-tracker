'use client'

import { useAdminAccess } from '@/components/account/AccountStatus'
import { useOwnProfile } from '@/lib/hooks/use-own-profile'
import { mayWith, profileAccess, type NeededPermission } from '@/lib/permissions'

/**
 * Whether to draw administrator controls, in the shape `useOwnProfile<{ is_admin }>` returned before, so a page keeps its
 * loading and error handling. The root layout's answer is used when it has one (no request at all); otherwise the profile is
 * read from the server as before, with its retry and sign-in handling.
 */
export function useAdminStatus({ enabled = true }: { enabled?: boolean } = {}) {
  const known = useAdminAccess()
  const fallback = useOwnProfile<{ is_admin: boolean; permissions?: readonly string[] }>({ noCache: true, enabled: enabled && known === null })
  if (known !== null) return { profile: { is_admin: known.administrator, permissions: known.permissions }, loadFailed: false, retry: fallback.retry }
  return fallback
}

/** Whether to draw what this permission allows (V2.3.6): full administrators and whoever holds it. Not known counts as no; the server and the database ask again. */
export const useMay = (permission: NeededPermission): boolean => mayWith(profileAccess(useAdminStatus().profile), permission)
