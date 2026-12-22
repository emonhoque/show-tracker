// V2.2 WS-K (FT-0329): what a member has explored. Pure: the catalog's guides plus the revision the member last opened of each.
// Opening a guide is all that counts (no checkboxes, timers or quizzes). A guide revised since is Updated and counts as outstanding;
// a guide first published in the current catalog revision and not opened is New.

import type { ExploreCatalog, ExploreCategory, ExploreGuide } from '@/lib/explore/catalog'

export type GuideState = 'new' | 'updated' | 'explored' | 'unexplored'
export type ExploreView = 'all' | 'unexplored' | 'new'

export interface GuideStatus { guide: ExploreGuide; state: GuideState }
export interface CategoryProgress { category: ExploreCategory; guides: GuideStatus[]; explored: number }
export interface ExploreSummary {
  total: number
  explored: number
  categories: CategoryProgress[]
  /** The first guide still to explore, in catalog order; null when everything is explored. */
  next: ExploreGuide | null
  /** True only when there is at least one eligible guide and every one is explored at its current revision. */
  complete: boolean
}

export function guideState(guide: ExploreGuide, catalogRevision: number, opened: ReadonlyMap<string, number>): GuideState {
  const revision = opened.get(guide.key)
  if (revision === undefined) return guide.addedIn >= catalogRevision && catalogRevision > 1 ? 'new' : 'unexplored'
  return revision >= guide.revision ? 'explored' : 'updated'
}

export function summarize(catalog: ExploreCatalog, guides: readonly ExploreGuide[], opened: ReadonlyMap<string, number>): ExploreSummary {
  const statuses = guides.map((guide): GuideStatus => ({ guide, state: guideState(guide, catalog.revision, opened) }))
  const categories = catalog.categories
    .map((category): CategoryProgress => {
      const own = statuses.filter((status) => status.guide.category === category.key)
      return { category, guides: own, explored: own.filter((status) => status.state === 'explored').length }
    })
    .filter((category) => category.guides.length > 0)
  const explored = statuses.filter((status) => status.state === 'explored').length
  const next = categories.flatMap((category) => category.guides).find((status) => status.state !== 'explored')?.guide ?? null
  return { total: guides.length, explored, categories, next, complete: guides.length > 0 && explored === guides.length }
}

/** The guides of a view, by category (empty categories are left out). */
export function viewOf(summary: ExploreSummary, view: ExploreView): CategoryProgress[] {
  if (view === 'all') return summary.categories
  const keep = (state: GuideState) => (view === 'unexplored' ? state === 'unexplored' || state === 'new' || state === 'updated' : state === 'new' || state === 'updated')
  return summary.categories
    .map((category) => ({ ...category, guides: category.guides.filter((status) => keep(status.state)) }))
    .filter((category) => category.guides.length > 0)
}

/** Previous and next guide in reading order (catalog order of the member's available guides). */
export function neighbours(guides: readonly ExploreGuide[], catalog: ExploreCatalog, key: string): { previous: ExploreGuide | null; next: ExploreGuide | null } {
  const order = catalog.categories.flatMap((category) => guides.filter((guide) => guide.category === category.key))
  const index = order.findIndex((guide) => guide.key === key)
  return { previous: index > 0 ? order[index - 1] : null, next: index >= 0 && index < order.length - 1 ? order[index + 1] : null }
}
