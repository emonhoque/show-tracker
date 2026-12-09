import { requireSettingsAdmin } from '@/lib/settings-admin.server'
import ArtistManagement from '@/components/artists/ArtistManagement'

export default async function ArtistManagementPage() {
  await requireSettingsAdmin('artist-management')
  return <ArtistManagement />
}
