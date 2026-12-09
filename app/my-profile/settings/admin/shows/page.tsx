import { requireSettingsAdmin } from '@/lib/settings-admin.server'
import ShowManagementDirectory from '@/components/admin/ShowManagementDirectory'

export default async function Page() {
  await requireSettingsAdmin('show-management')
  return <ShowManagementDirectory />
}
