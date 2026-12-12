import type { Metadata } from 'next'
import { requireSettingsAdmin } from '@/lib/settings-admin.server'

export const metadata: Metadata = { title: 'Administration' }

export default async function AdministrationPage() {
  await requireSettingsAdmin('administration')
  return null
}
