import { redirect } from 'next/navigation'
import { requireAdmin } from '@/lib/admin'
import BadgesAdmin from './BadgesAdmin'

export default async function BadgesAdminPage() {
  const access = await requireAdmin()
  if (!access.ok) redirect(access.response.status === 401
    ? '/auth/login?next=/my-profile/badges/admin' : '/my-profile/settings')
  return <BadgesAdmin />
}
