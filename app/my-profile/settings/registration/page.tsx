import { redirect } from 'next/navigation'
import { Suspense } from 'react'
import { AdminRecordsLoading, AdminWorkspaceLayout } from '@/components/AdminWorkspace'
import { ErrorState } from '@/components/ui/state-panel'
import { registrationSettingsSchema } from '@/lib/auth/registration'
import { createSupabaseServerClient } from '@/lib/supabase/server'
import { requireAdmin } from '@/lib/admin'
import { RegistrationForm } from './RegistrationForm'
import { RegistrationMembers } from './RegistrationMembers'
import { getMemberPage, memberPageSize } from './members.server'

export default async function RegistrationSettingsPage({ searchParams }: PageProps<'/my-profile/settings/registration'>) {
  const access = await requireAdmin()
  if (!access.ok) {
    redirect(access.response.status === 401
      ? '/auth/login?next=/my-profile/settings/registration'
      : '/my-profile/settings')
  }

  const [supabase, { page }] = await Promise.all([createSupabaseServerClient(), searchParams])

  return (
    <AdminWorkspaceLayout title="Registration settings" description="Choose who can create a Show Tracker account.">
      <div className="grid items-start gap-6 xl:grid-cols-[minmax(19rem,0.75fr)_minmax(0,1.25fr)]">
        <Suspense fallback={<AdminRecordsLoading label="Loading registration settings" />}>
          <RegistrationPolicy supabase={supabase} />
        </Suspense>
        <Suspense fallback={<AdminRecordsLoading label="Loading members" />}>
          <MemberDirectory supabase={supabase} page={page} />
        </Suspense>
      </div>
    </AdminWorkspaceLayout>
  )
}

async function MemberDirectory({ supabase, page }: {
  supabase: Awaited<ReturnType<typeof createSupabaseServerClient>>
  page?: string | string[]
}) {
  const requested = typeof page === 'string' && /^[1-9]\d{0,5}$/.test(page) ? Number(page) : 1
  const list = await getMemberPage(supabase, requested)
  return <RegistrationMembers key={requested} list={list} page={requested} pageSize={memberPageSize} />
}

async function RegistrationPolicy({ supabase }: { supabase: Awaited<ReturnType<typeof createSupabaseServerClient>> }) {
  const { data, error } = await supabase.rpc('get_registration_settings')
  const settings = registrationSettingsSchema.safeParse(data)
  return !error && settings.success
    ? <RegistrationForm key={settings.data.revision} initial={settings.data} />
    : <ErrorState title="Registration settings are unavailable" description="Reload this page to try again." />
}
