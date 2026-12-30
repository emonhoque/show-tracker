import type { Metadata } from 'next'
import { requireSettingsAdmin } from '@/lib/settings-admin.server'
import { uuidParam } from '@/lib/api-schemas'
import type { SettingsSearch } from '@/lib/settings-sections'
import AuditLogAdmin from '@/components/audit/AuditLog'

export const metadata: Metadata = { title: 'Audit Log' }

export default async function AuditLogPage({ searchParams }: { searchParams: Promise<SettingsSearch> }) {
  await requireSettingsAdmin('audit-log')
  const search = await searchParams
  const importId = uuidParam.safeParse(search.import), entity = uuidParam.safeParse(search.entity)
  return <AuditLogAdmin opened={importId.success ? { id: importId.data, of: 'import' } : entity.success ? { id: entity.data, of: 'record' } : undefined} />
}
