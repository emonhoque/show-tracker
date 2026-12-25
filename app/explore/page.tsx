import type { Metadata } from 'next'
import { notFound } from 'next/navigation'
import { ExploreCatalog } from '@/components/explore/ExploreCatalog'
import { PageTitleBar } from '@/components/ui/page-title-bar'
import { readExplore, memberIsAdmin } from '@/lib/explore/read.server'
import { getAuthenticatedUser } from '@/lib/supabase/server'
import '../shows/shows.css'
import '@/components/explore/explore.css'
import { redirectSignedOut } from '@/lib/auth/refusal-page'

export const metadata: Metadata = { title: 'Explore' }
export const dynamic = 'force-dynamic'

// Explore Show Tracker (FT-0329): the guides, the member's own progress, and where to continue. Hidden (not found) until a guide is published.
export default async function ExplorePage() {
  const { supabase, user } = await getAuthenticatedUser()
  if (!user) redirectSignedOut(supabase)
  const state = await readExplore(supabase, user.id, await memberIsAdmin(user.id))
  if (!state) notFound()
  const { summary } = state
  return (
    <main id="main-content" tabIndex={-1} className="show-page explore">
      <PageTitleBar title="Explore Show Tracker" />
      <p className="explore-lead">Short guides to what Show Tracker can do. Opening a guide marks it explored.</p>
      <ExploreCatalog
        total={summary.total}
        explored={summary.explored}
        nextKey={summary.next?.key ?? null}
        nextTitle={summary.next?.title ?? null}
        categories={summary.categories.map((category) => ({
          key: category.category.key, title: category.category.title, explored: category.explored,
          guides: category.guides.map(({ guide, state: guideState }) => ({ key: guide.key, title: guide.title, summary: guide.summary, state: guideState })),
        }))}
      />
    </main>
  )
}
