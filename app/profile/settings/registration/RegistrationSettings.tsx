import { cache, Suspense } from 'react'
import { AdminRecordsLoading } from '@/components/AdminWorkspace'
import { ErrorState } from '@/components/ui/state-panel'
import { registrationSettingsSchema } from '@/lib/auth/registration'
import { createSupabaseServerClient } from '@/lib/supabase/server'
import { requireSettingsAdmin } from '@/lib/settings-admin.server'
import { registrationTabFromSearch, type SettingsSearch } from '@/lib/settings-sections'
import { readAccountFunctions } from '@/lib/accounts/holder.server'
import { readAppeals, readDeletionFeedback } from './account-actions'
import { loadMembersForSearch } from './actions'
import { Appeals } from './Appeals'
import { RegistrationForm } from './RegistrationForm'
import { RegistrationMembers } from './RegistrationMembers'
import { RegistrationMembersTabs } from './RegistrationMembersTabs'
import { getMemberPage, memberOrder, memberPageSize } from './members.server'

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
      openAppeals={(
        <Suspense fallback={null}>
          <OpenAppeals />
        </Suspense>
      )}
      appeals={tab === 'appeals' && (
        <Suspense fallback={<AdminRecordsLoading label="Loading appeals" />}>
          <AppealsTab />
        </Suspense>
      )}
      members={tab === 'members' && (
        <Suspense fallback={<AdminRecordsLoading label="Loading members" />}>
          <MemberDirectory page={search.page} order={search.order} />
        </Suspense>
      )}
    />
  )
}

async function MemberCount() {
  const { members } = await loadMembersForSearch(null, 'joined')
  return members?.length ?? <span className="text-sm">Unavailable</span>
}

/** Read once for the page: the number on the tab and the tab itself. */
const openAppeals = cache(() => readAppeals('open'))

async function OpenAppeals() {
  const open = (await openAppeals())?.open ?? 0
  return open > 0 ? <span className="appeal-count">{open}<span className="sr-only"> open</span></span> : null
}

async function AppealsTab() {
  return <Appeals initial={await openAppeals()} />
}

async function MemberDirectory({ page, order }: { page?: string | string[]; order?: string | string[] }) {
  const requested = typeof page === 'string' && /^[1-9]\d{0,5}$/.test(page) ? Number(page) : 1
  const chosen = memberOrder.parse(order)
  const supabase = await createSupabaseServerClient()
  const [list, functions, feedback] = await Promise.all([getMemberPage(supabase, requested, chosen), readAccountFunctions(supabase), readDeletionFeedback()])
  return <RegistrationMembers key={`${chosen} ${requested}`} list={list} page={requested} order={chosen} pageSize={memberPageSize} plannedDeletion={functions.deletion} feedback={feedback} />
}

async function RegistrationPolicy() {
  const supabase = await createSupabaseServerClient()
  const { data, error } = await supabase.rpc('get_registration_settings')
  const settings = registrationSettingsSchema.safeParse(data)
  return !error && settings.success
    ? <RegistrationForm key={settings.data.revision} initial={settings.data} />
    : <ErrorState title="Registration settings are unavailable" description="Reload this page to try again." />
}
