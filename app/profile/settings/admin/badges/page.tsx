import type { Metadata } from 'next'
import { requireSettingsAdmin } from '@/lib/settings-admin.server'
import BadgesAdmin from '@/app/my-profile/badges/admin/BadgesAdmin'

export const metadata: Metadata = { title: 'Secret Badges' }

export default async function SecretBadgesPage() {
  await requireSettingsAdmin('secret-badges')
  return <BadgesAdmin />
}
