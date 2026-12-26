import type { Metadata } from 'next'
import { requireSettingsAdmin } from '@/lib/settings-admin.server'
import { uuidParam } from '@/lib/api-schemas'
import type { SettingsSearch } from '@/lib/settings-sections'
import AuditLogAdmin from '@/components/audit/AuditLog'

export const metadata: Metadata = { title: 'Audit Log' }

export default async function AuditLogPage({ searchParams }: { searchParams: Promise<SettingsSearch> }) {
  await requireSettingsAdmin('audit-log')
  const importId = uuidParam.safeParse((await searchParams).import)
  return <AuditLogAdmin importId={importId.success ? importId.data : undefined} />
}
