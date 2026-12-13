import type { Metadata } from 'next'
import { requireSettingsAdmin } from '@/lib/settings-admin.server'
import ArtistManagement from '@/components/artists/ArtistManagement'

export const metadata: Metadata = { title: 'Artist Management' }

export default async function ArtistManagementPage() {
  await requireSettingsAdmin('artist-management')
  return <ArtistManagement />
}
