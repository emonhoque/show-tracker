import { redirect } from 'next/navigation'
import { legacySettingsSection, settingsRedirectHref, type SettingsSearch } from '@/lib/settings-sections'

export default async function SettingsPage({ searchParams }: { searchParams: Promise<SettingsSearch> }) {
  const search = await searchParams
  if (search.section !== undefined) redirect(settingsRedirectHref(legacySettingsSection(search.section), search))
  return null
}
