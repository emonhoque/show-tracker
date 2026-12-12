import type { Metadata } from 'next'
import { requireSettingsAdmin } from '@/lib/settings-admin.server'
import IntegrationsJobs from '@/components/admin/IntegrationsJobs'

export const metadata: Metadata = { title: 'Integrations & Jobs' }

export default async function Page() {
  await requireSettingsAdmin('integrations')
  return <IntegrationsJobs />
}
