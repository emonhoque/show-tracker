import { Suspense } from 'react'
import { AdminRecordsLoading } from '@/components/AdminWorkspace'
import { ErrorState } from '@/components/ui/state-panel'
import { registrationSettingsSchema } from '@/lib/auth/registration'
import { createSupabaseServerClient } from '@/lib/supabase/server'
import { requireSettingsAdmin } from '@/lib/settings-admin.server'
import { registrationTabFromSearch, type SettingsSearch } from '@/lib/settings-sections'
import { loadMembersForSearch } from './actions'
import { RegistrationForm } from './RegistrationForm'
import { RegistrationMembers } from './RegistrationMembers'
import { RegistrationMembersTabs } from './RegistrationMembersTabs'
import { getMemberPage, memberPageSize } from './members.server'

export default async function RegistrationSettingsPage({ searchParams }: { searchParams: Promise<SettingsSearch> }) {
  await requireSettingsAdmin('registration')

  const search = await searchParams
  const tab = registrationTabFromSearch(search)

  return (
    <RegistrationMembersTabs
      tab={tab}
      policy={tab === 'overview' && (
        <Suspense fallback={<AdminRecordsLoading label="Loading registration settings" />}>
          <RegistrationPolicy />
        </Suspense>
      )}
      memberCount={tab === 'overview' && (
        <Suspense fallback={<span className="text-sm">Loading…</span>}>
          <MemberCount />
        </Suspense>
      )}
      members={tab === 'members' && (
        <Suspense fallback={<AdminRecordsLoading label="Loading members" />}>
          <MemberDirectory page={search.page} />
        </Suspense>
      )}
    />
  )
}

async function MemberCount() {
  const { members } = await loadMembersForSearch()
  return members?.length ?? <span className="text-sm">Unavailable</span>
}

async function MemberDirectory({ page }: { page?: string | string[] }) {
  const requested = typeof page === 'string' && /^[1-9]\d{0,5}$/.test(page) ? Number(page) : 1
  const supabase = await createSupabaseServerClient()
  const list = await getMemberPage(supabase, requested)
  return <RegistrationMembers key={requested} list={list} page={requested} pageSize={memberPageSize} />
}

async function RegistrationPolicy() {
  const supabase = await createSupabaseServerClient()
  const { data, error } = await supabase.rpc('get_registration_settings')
  const settings = registrationSettingsSchema.safeParse(data)
  return !error && settings.success
    ? <RegistrationForm key={settings.data.revision} initial={settings.data} />
    : <ErrorState title="Registration settings are unavailable" description="Reload this page to try again." />
}
