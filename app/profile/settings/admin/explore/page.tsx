import type { Metadata } from 'next'
import { ExploreAdmin, type ExploreCounts } from '@/components/explore/ExploreAdmin'
import { loadExploreCatalog } from '@/lib/explore/load'
import { requireSettingsAdmin } from '@/lib/settings-admin.server'
import { getAuthenticatedUser } from '@/lib/supabase/server'

export const metadata: Metadata = { title: 'Explore' }
export const dynamic = 'force-dynamic'

export default async function Page() {
  await requireSettingsAdmin('explore')
  const { supabase } = await getAuthenticatedUser()
  // Aggregate counts only, from a function that never returns a member (MIG-097).
  const { data } = await supabase.rpc('admin_explore_counts')
  const setting = await supabase.rpc('feature_enabled', { p_feature: 'explore' })
  return <ExploreAdmin catalog={loadExploreCatalog()} counts={(data as ExploreCounts | null) ?? null} enabled={setting.error ? null : setting.data === true} />
}
