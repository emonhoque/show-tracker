import { redirect } from 'next/navigation'
import { requireSettingsAdmin } from '@/lib/settings-admin.server'
import { settingsRedirectHref, type SettingsSearch } from '@/lib/settings-sections'

export default async function LegacyRegistrationPage({ searchParams }: { searchParams: Promise<SettingsSearch> }) {
  await requireSettingsAdmin('registration')
  redirect(settingsRedirectHref('registration', await searchParams))
}
