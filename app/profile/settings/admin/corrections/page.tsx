import type { Metadata } from 'next'
import { requireSettingsAdmin } from '@/lib/settings-admin.server'
import { CorrectionsAdmin } from '@/components/admin/CorrectionsAdmin'

export const metadata: Metadata = { title: 'Corrections' }

export default async function Page() {
  await requireSettingsAdmin('corrections')
  return <CorrectionsAdmin />
}
