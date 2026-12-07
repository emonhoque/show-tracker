import { requireSettingsAdmin } from '@/lib/settings-admin.server'

export default async function AdministrationPage() {
  await requireSettingsAdmin('administration')
  return null
}
