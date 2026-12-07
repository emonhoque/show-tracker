import { redirect } from 'next/navigation'
import { requireAdmin } from '@/lib/admin'
import InvitationsAdmin from './InvitationsAdmin'

export default async function InvitationsAdminPage() {
  const access = await requireAdmin()
  if (!access.ok) redirect(access.response.status === 401
    ? '/auth/login?next=/my-profile/invitations/admin' : '/my-profile/settings')
  return <InvitationsAdmin />
}
