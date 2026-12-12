import type { Metadata } from 'next'
import { requireSettingsAdmin } from '@/lib/settings-admin.server'
import BulkImportAdmin from '@/components/show-import/BulkImport'

export const metadata: Metadata = { title: 'Bulk Import' }

export default async function BulkImportPage() {
  await requireSettingsAdmin('bulk-import')
  return <BulkImportAdmin />
}
