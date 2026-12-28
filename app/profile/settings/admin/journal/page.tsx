import type { Metadata } from 'next'
import { JournalAdmin } from '@/components/admin/JournalAdmin'
import { requireSettingsAdmin } from '@/lib/settings-admin.server'

export const metadata: Metadata = { title: 'Journal' }
export const dynamic = 'force-dynamic'

export default async function Page() {
  await requireSettingsAdmin('journal')
  return <JournalAdmin />
}
