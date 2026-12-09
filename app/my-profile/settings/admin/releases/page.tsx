import { requireSettingsAdmin } from '@/lib/settings-admin.server'
import ReleaseManagement from '@/components/releases/ReleaseManagement'

export default async function ReleaseManagementPage() {
  await requireSettingsAdmin('release-management')
  return <ReleaseManagement />
}
