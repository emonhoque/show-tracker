import { redirect } from 'next/navigation'
import { requireSettingsAdmin } from '@/lib/settings-admin.server'
import { settingsRedirectHref, type SettingsSearch } from '@/lib/settings-sections'

export default async function BadgesAdminPage({ searchParams }: { searchParams: Promise<SettingsSearch> }) {
  await requireSettingsAdmin('secret-badges')
  redirect(settingsRedirectHref('secret-badges', await searchParams))
}
