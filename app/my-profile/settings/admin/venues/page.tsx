import { requireSettingsAdmin } from '@/lib/settings-admin.server'
import VenueManagement from '@/components/admin/VenueManagement'

export default async function Page() {
  await requireSettingsAdmin('venue-management')
  return <VenueManagement />
}
