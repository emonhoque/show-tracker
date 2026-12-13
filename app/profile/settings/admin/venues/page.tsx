import type { Metadata } from 'next'
import { requireSettingsAdmin } from '@/lib/settings-admin.server'
import VenueManagement from '@/components/admin/VenueManagement'

export const metadata: Metadata = { title: 'Venue Management' }

export default async function Page() {
  await requireSettingsAdmin('venue-management')
  return <VenueManagement />
}
