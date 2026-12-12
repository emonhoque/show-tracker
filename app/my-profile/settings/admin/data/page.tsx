import type { Metadata } from 'next'
import { requireSettingsAdmin } from '@/lib/settings-admin.server'
import DataManagement from '@/components/admin/DataManagement'

export const metadata: Metadata = { title: 'Data Management' }

export default async function Page() {
  await requireSettingsAdmin('data-management')
  return <DataManagement />
}
