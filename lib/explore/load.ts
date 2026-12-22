// The catalog the application serves: the published one, or the small demo catalog in Demo Mode (D-11g).
import { exploreCatalog } from '@/content/explore/catalog'
import { demoExploreCatalog } from '@/content/explore/demo-catalog'
import { isDemoMode } from '@/lib/supabase/project-guard'
import { availableGuides, type ExploreCatalog, type ExploreGuide } from '@/lib/explore/catalog'

// The Demo serves the published catalog (so the public demo shows the real guides and the captures are made from them); the small
// fixture stands in only while nothing is published.
const published = exploreCatalog.guides.some((guide) => guide.status === 'published')
export const loadExploreCatalog = (): ExploreCatalog => (isDemoMode() && !published ? demoExploreCatalog : exploreCatalog)

/** Explore exists for a member only while at least one published guide is available to them: until then every entry stays hidden. */
export function exploreGuidesFor(isAdmin: boolean): { catalog: ExploreCatalog; guides: ExploreGuide[] } {
  const catalog = loadExploreCatalog()
  return { catalog, guides: availableGuides(catalog, { isAdmin }) }
}
export const exploreAvailable = (isAdmin: boolean) => exploreGuidesFor(isAdmin).guides.length > 0
