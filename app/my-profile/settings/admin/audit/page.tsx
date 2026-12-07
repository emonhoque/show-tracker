import { requireSettingsAdmin } from '@/lib/settings-admin.server'
import AuditLogAdmin from '@/components/audit/AuditLog'

export default async function AuditLogPage() {
  await requireSettingsAdmin('audit-log')
  return <AuditLogAdmin />
}
