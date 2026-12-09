import { requireSettingsAdmin } from '@/lib/settings-admin.server'
import IntegrationsJobs from '@/components/admin/IntegrationsJobs'

export default async function Page() {
  await requireSettingsAdmin('integrations')
  return <IntegrationsJobs />
}
