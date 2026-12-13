import type { Metadata } from 'next'
import { requireSettingsAdmin } from '@/lib/settings-admin.server'
import GroupManagement from '@/components/groups/GroupManagement'

export const metadata: Metadata = { title: 'Group Management' }

export default async function GroupManagementPage() {
  await requireSettingsAdmin('group-management')
  return <GroupManagement />
}
