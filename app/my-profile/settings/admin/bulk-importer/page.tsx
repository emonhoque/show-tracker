import { requireSettingsAdmin } from '@/lib/settings-admin.server'
import BulkImportAdmin from '@/components/show-import/BulkImport'

export default async function BulkImportPage() {
  await requireSettingsAdmin('bulk-import')
  return <BulkImportAdmin />
}
