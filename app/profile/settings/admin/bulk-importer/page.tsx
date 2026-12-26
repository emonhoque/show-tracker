import type { Metadata } from 'next'
import { requireSettingsAdmin } from '@/lib/settings-admin.server'
import ImportExport from '@/components/import-export/ImportExport'
import { importExportViewFromSearch, type SettingsSearch } from '@/lib/settings-sections'

export const metadata: Metadata = { title: 'Import & Export' }

/** Settings, Import & Export (V2.2.5). The address and the section id stay those of Bulk Import, so older links and bookmarks keep working. */
export default async function ImportExportPage({ searchParams }: { searchParams: Promise<SettingsSearch> }) {
  await requireSettingsAdmin('bulk-import')
  return <ImportExport start={importExportViewFromSearch(await searchParams)} />
}
