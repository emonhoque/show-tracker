import type { Metadata } from 'next'
import { requireSettingsAdmin } from '@/lib/settings-admin.server'
import { AccessManagement } from '@/components/admin/AccessManagement'

export const metadata: Metadata = { title: 'Access Management' }

export default async function Page() {
  await requireSettingsAdmin('access')
  return <AccessManagement />
}
