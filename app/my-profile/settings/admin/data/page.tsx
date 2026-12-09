import { requireSettingsAdmin } from '@/lib/settings-admin.server'
import DataManagement from '@/components/admin/DataManagement'

export default async function Page() {
  await requireSettingsAdmin('data-management')
  return <DataManagement />
}
