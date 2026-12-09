import { requireSettingsAdmin } from '@/lib/settings-admin.server'
import GroupManagement from '@/components/groups/GroupManagement'

export default async function GroupManagementPage() {
  await requireSettingsAdmin('group-management')
  return <GroupManagement />
}
