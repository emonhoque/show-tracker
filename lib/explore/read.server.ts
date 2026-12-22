import 'server-only'
import type { SupabaseClient } from '@supabase/supabase-js'
import { createSupabaseAdminClient } from '@/lib/supabase/admin'
import { exploreGuidesFor } from '@/lib/explore/load'
import { summarize, type ExploreSummary } from '@/lib/explore/progress'
import type { ExploreCatalog, ExploreGuide } from '@/lib/explore/catalog'

// V2.2 WS-K (FT-0329): the server side of Explore Show Tracker. A member's progress is read and written on their own session
// (own rows only, no administrator exception). The one elevated call is the Expert award, which only the server may make.

/** Administrator status through the retained admin client (app_admins has no member grant). */
export async function memberIsAdmin(userId: string): Promise<boolean> {
  const { data } = await createSupabaseAdminClient().from('app_admins').select('user_id').eq('user_id', userId).maybeSingle()
  return Boolean(data)
}

export async function readOpened(db: SupabaseClient, userId: string): Promise<Map<string, number>> {
  const { data, error } = await db.from('explore_progress').select('guide_key, revision').eq('user_id', userId).limit(1000)
  if (error) throw error
  return new Map((data ?? []).map((row: { guide_key: string; revision: number }) => [row.guide_key, row.revision]))
}

export interface ExploreState { catalog: ExploreCatalog; guides: ExploreGuide[]; opened: Map<string, number>; summary: ExploreSummary }

/** Everything the Explore pages show for a member; null when there is nothing to explore (the pages then answer not found). */
export async function readExplore(db: SupabaseClient, userId: string, isAdmin: boolean): Promise<ExploreState | null> {
  const { catalog, guides } = exploreGuidesFor(isAdmin)
  if (guides.length === 0) return null
  const opened = await readOpened(db, userId)
  return { catalog, guides, opened, summary: summarize(catalog, guides, opened) }
}

/**
 * Records that the member opened a guide at its current revision, then awards Show Tracker Expert when every guide available to them
 * is explored. An empty catalog never awards (the guide list would be empty and the database refuses it too). Never removes anything.
 */
export async function markGuide(db: SupabaseClient, userId: string, isAdmin: boolean, key: string): Promise<{ status: 'marked' | 'not_found'; awarded: boolean }> {
  const { catalog, guides } = exploreGuidesFor(isAdmin)
  const guide = guides.find((candidate) => candidate.key === key)
  if (!guide) return { status: 'not_found', awarded: false }
  const { error } = await db.from('explore_progress').upsert({ guide_key: guide.key, revision: guide.revision }, { onConflict: 'user_id,guide_key' })
  if (error) throw error
  const opened = await readOpened(db, userId)
  if (!summarize(catalog, guides, opened).complete) return { status: 'marked', awarded: false }
  const { data, error: awardError } = await createSupabaseAdminClient()
    .rpc('award_show_tracker_expert', { p_user: userId, p_guides: guides.map((g) => ({ key: g.key, revision: g.revision })) })
  if (awardError) throw awardError
  return { status: 'marked', awarded: data === 'awarded' }
}

export interface HomeExplore { explored: number; total: number; nextKey: string; nextTitle: string }

/**
 * The quiet entry on Home: nothing unless a guide is published for the member, they have not closed it, and something is left to
 * explore. The catalog check is a static file, so with no published guide this costs no query at all.
 */
export async function readHomeExplore(db: SupabaseClient, userId: string): Promise<HomeExplore | null> {
  if (!exploreGuidesFor(true).guides.length) return null
  const [dismissal, admin] = await Promise.all([
    db.from('explore_home_dismissal').select('user_id').eq('user_id', userId).maybeSingle(),
    memberIsAdmin(userId),
  ])
  if (dismissal.error) throw dismissal.error
  if (dismissal.data) return null
  const state = await readExplore(db, userId, admin)
  if (!state || !state.summary.next) return null
  return { explored: state.summary.explored, total: state.summary.total, nextKey: state.summary.next.key, nextTitle: state.summary.next.title }
}
