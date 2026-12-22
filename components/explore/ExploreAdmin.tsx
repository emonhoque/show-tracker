import { AdminWorkspaceLayout } from '@/components/AdminWorkspace'
import type { ExploreCatalog } from '@/lib/explore/catalog'
import { ExploreAvailabilitySwitch } from '@/components/explore/ExploreAvailabilitySwitch'
import { Disclosure } from '@/components/ui/disclosure'
import '@/components/explore/explore.css'

export interface ExploreCounts { members: number; guides: Array<{ key: string; revision: number; members: number | null }> }

/**
 * The administrator's view of Explore Show Tracker (WS-K): the catalog's revision and history, and for each guide how many members
 * opened its current revision. Counts only, never who: a count under five is shown as "fewer than 5", and no member is named.
 */
export function ExploreAdmin({ catalog, counts, enabled }: { catalog: ExploreCatalog; counts: ExploreCounts | null; enabled: boolean | null }) {
  const published = catalog.guides.filter((guide) => guide.status === 'published')
  const retired = catalog.guides.length - published.length
  const updated = published.filter((guide) => guide.revision > 1)
  const opened = (key: string, revision: number) => {
    if (!counts) return 'Not available'
    const row = counts.guides.find((entry) => entry.key === key && entry.revision >= revision)
    return row ? (row.members === null ? 'Fewer than 5' : String(row.members)) : 'Fewer than 5'
  }
  const title = (key: string) => catalog.guides.find((guide) => guide.key === key)?.title ?? key
  return (
    <AdminWorkspaceLayout section="explore" title="Explore Show Tracker" description="The published catalog, its history and how many members explored each guide. Counts only: no member's reading is shown.">
      <ExploreAvailabilitySwitch enabled={enabled} />
      <dl className="explore-admin-facts">
        <div><dt>Catalog revision</dt><dd>{catalog.revision}</dd></div>
        <div><dt>Last reviewed against</dt><dd>Version {catalog.reviewedApp}</dd></div>
        <div><dt>Last published</dt><dd>{catalog.publishedAt ?? 'Not yet'}</dd></div>
        <div><dt>Guides</dt><dd>{published.length} published, {retired} retired</dd></div>
        <div><dt>Revised (members explore again)</dt><dd>{updated.length}</dd></div>
      </dl>
      {published.length === 0 ? <p className="explore-empty">No guide is published, so Explore Show Tracker is hidden from members whatever the setting.</p> : (
        <Disclosure title="Guides" as="h3" summary={`${published.length} published, with how many members opened each`} className="explore-admin-guides">
          <ul className="explore-guides">
            {published.map((guide) => (
              <li key={guide.key} className="explore-admin-row">
                <span className="explore-guide-title">{guide.title}{guide.audience === 'admin' ? ' (administrators)' : ''}</span>
                <span className="explore-guide-summary">Revision {guide.revision} · opened by {opened(guide.key, guide.revision)}{counts ? ` of ${counts.members} members` : ''}</span>
              </li>
            ))}
          </ul>
        </Disclosure>
      )}
      {catalog.history.length > 0 && (
        <>
          <h3 className="explore-admin-heading">Publication history</h3>
          <ul className="explore-guides">
            {[...catalog.history].sort((a, b) => b.revision - a.revision).map((entry) => (
              <li key={entry.revision} className="explore-admin-row">
                <span className="explore-guide-title">Revision {entry.revision} · {entry.publishedAt} · version {entry.app}</span>
                <span className="explore-guide-summary">{entry.summary}{entry.added.length ? ` Added: ${entry.added.map(title).join(', ')}.` : ''}{entry.updated.length ? ` Revised: ${entry.updated.map(title).join(', ')}.` : ''}{entry.retired.length ? ` Retired: ${entry.retired.map(title).join(', ')}.` : ''}</span>
              </li>
            ))}
          </ul>
        </>
      )}
    </AdminWorkspaceLayout>
  )
}
