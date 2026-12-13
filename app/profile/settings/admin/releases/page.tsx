import type { Metadata } from 'next'
import { requireSettingsAdmin } from '@/lib/settings-admin.server'
import ReleaseManagement from '@/components/releases/ReleaseManagement'

export const metadata: Metadata = { title: 'Release Management' }

export default async function ReleaseManagementPage() {
  await requireSettingsAdmin('release-management')
  return <ReleaseManagement />
}
