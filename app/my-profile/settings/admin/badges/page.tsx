import { requireSettingsAdmin } from '@/lib/settings-admin.server'
import BadgesAdmin from '@/app/my-profile/badges/admin/BadgesAdmin'

export default async function SecretBadgesPage() {
  await requireSettingsAdmin('secret-badges')
  return <BadgesAdmin />
}
