import type { Metadata } from 'next'
import { requireSettingsAdmin } from '@/lib/settings-admin.server'
import Infrastructure from '@/components/admin/Infrastructure'

export const metadata: Metadata = { title: 'Infrastructure' }

export default async function Page() {
  await requireSettingsAdmin('infrastructure')
  return <Infrastructure />
}
