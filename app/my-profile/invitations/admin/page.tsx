import { redirect } from 'next/navigation'
import { requireSettingsAdmin } from '@/lib/settings-admin.server'
import { settingsRedirectHref, type SettingsSearch } from '@/lib/settings-sections'

export default async function InvitationsAdminPage({ searchParams }: { searchParams: Promise<SettingsSearch> }) {
  await requireSettingsAdmin('invitations')
  redirect(settingsRedirectHref('invitations', await searchParams))
}
