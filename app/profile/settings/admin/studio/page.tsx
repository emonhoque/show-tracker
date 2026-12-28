import type { Metadata } from 'next'
import { StudioAdmin } from '@/components/admin/StudioAdmin'
import { requireSettingsAdmin } from '@/lib/settings-admin.server'

export const metadata: Metadata = { title: 'Studio' }
export const dynamic = 'force-dynamic'

export default async function Page() {
  await requireSettingsAdmin('studio')
  return <StudioAdmin />
}
