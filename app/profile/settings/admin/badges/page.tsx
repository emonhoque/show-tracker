import type { Metadata } from 'next'
import { mayWith } from '@/lib/permissions'
import { requireSettingsAdmin } from '@/lib/settings-admin.server'
import BadgesAdmin from '@/app/profile/badges/admin/BadgesAdmin'

export const metadata: Metadata = { title: 'Secret Badges' }

export default async function SecretBadgesPage() {
  const access = await requireSettingsAdmin('secret-badges')
  return <BadgesAdmin mayRevoke={mayWith(access, 'badges.revoke')} />
}
