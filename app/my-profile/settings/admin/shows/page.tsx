import type { Metadata } from 'next'
import { requireSettingsAdmin } from '@/lib/settings-admin.server'
import ShowManagementDirectory from '@/components/admin/ShowManagementDirectory'

export const metadata: Metadata = { title: 'Show Management' }

export default async function Page() {
  await requireSettingsAdmin('show-management')
  return <ShowManagementDirectory />
}
