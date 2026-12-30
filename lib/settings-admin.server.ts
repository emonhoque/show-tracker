import 'server-only'
import { redirect } from 'next/navigation'
import { requireAdmin, requirePermission } from '@/lib/admin'
import type { AdminAccess } from '@/lib/permissions'
import { sectionPermission, settingsHref, type AdministrationSection } from '@/lib/settings-sections'

/**
 * Every admin leaf (and every legacy admin entry) calls this on its own request, including RSC prefetch. The entry itself says who may open it
 * (lib/settings-sections.ts): full administrators, or also whoever holds its permission. The directory is for anybody with something in it.
 */
export async function requireSettingsAdmin(section: AdministrationSection | 'administration'): Promise<AdminAccess> {
  const permission = section === 'administration' ? null : sectionPermission(section)
  const access = section === 'administration' || permission ? await requirePermission(permission) : await requireAdmin()
  // Nobody could say who is asking: neither sign-in nor "not an administrator".
  if (!access.ok && access.response.status === 503) throw new Error('Your sign-in could not be checked.')
  if (!access.ok) redirect(access.response.status === 401
    ? `/auth/login?next=${encodeURIComponent(settingsHref(section))}` : settingsHref(null))
  return (access as Extract<typeof access, { ok: true }>).access
}
