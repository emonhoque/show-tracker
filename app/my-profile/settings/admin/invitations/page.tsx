import { requireSettingsAdmin } from '@/lib/settings-admin.server'
import InvitationsAdmin from '@/app/my-profile/invitations/admin/InvitationsAdmin'

export default async function InvitationsPage() {
  await requireSettingsAdmin('invitations')
  return <InvitationsAdmin />
}
