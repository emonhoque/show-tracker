import 'server-only'
import { redirect } from 'next/navigation'
import { requireAdmin } from '@/lib/admin'
import { settingsHref, type AdministrationSection } from '@/lib/settings-sections'

/** Every admin leaf (and every legacy admin entry) calls this on its own request, including RSC prefetch. */
export async function requireSettingsAdmin(section: AdministrationSection | 'administration') {
  const access = await requireAdmin()
  if (!access.ok) redirect(access.response.status === 401
    ? `/auth/login?next=${encodeURIComponent(settingsHref(section))}` : settingsHref(null))
}
