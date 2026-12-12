import type { Metadata } from 'next'
import { requireSettingsAdmin } from '@/lib/settings-admin.server'
import AuditLogAdmin from '@/components/audit/AuditLog'

export const metadata: Metadata = { title: 'Audit Log' }

export default async function AuditLogPage() {
  await requireSettingsAdmin('audit-log')
  return <AuditLogAdmin />
}
