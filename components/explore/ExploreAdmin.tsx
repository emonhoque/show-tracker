import { AdminWorkspaceLayout } from '@/components/AdminWorkspace'
import { formatAchievedOn as formatDay } from '@/components/achievements/format'
import type { ExploreCatalog, ExploreGuide, ExploreHistoryEntry } from '@/lib/explore/catalog'
import { AvailableTo } from '@/components/admin/AvailableTo'
import type { AvailableTo as Available } from '@/lib/feature-admin.server'
import { Disclosure } from '@/components/ui/disclosure'
import '@/components/admin/admin-directories.css'
import '@/components/settings/admin-directory.css'

export interface ExploreCounts { members: number; guides: Array<{ key: string; revision: number; members: number | null }> }

const CHANGES = [
  { field: 'added', label: 'Added' },
  { field: 'updated', label: 'Revised' },
  { field: 'retired', label: 'Retired' },
] as const

/** Only what the revision changed: "22 added, 1 revised". */
const changesOf = (entry: ExploreHistoryEntry) => CHANGES.filter(({ field }) => entry[field].length > 0)
const changeCounts = (entry: ExploreHistoryEntry) => changesOf(entry).map(({ field, label }) => `${entry[field].length} ${label.toLowerCase()}`).join(', ')
const guideCount = (count: number) => `${count} ${count === 1 ? 'guide' : 'guides'}`

/**
 * The administrator's view of Explore Show Tracker (WS-K): who has it, how many members opened the current revision of
 * each guide, and what each publication changed. Counts only, never who: a count under five is shown as "Fewer than 5".
 */
export function ExploreAdmin({ catalog, counts, available }: { catalog: ExploreCatalog; counts: ExploreCounts | null; available: Available | null }) {
  const published = catalog.guides.filter((guide) => guide.status === 'published')
  const retired = catalog.guides.length - published.length
  const revised = published.filter((guide) => guide.revision > 1).length
  /** The members who opened the current revision, or null: fewer than five, or none recorded. */
  const opened = (key: string, revision: number) => counts?.guides.find((entry) => entry.key === key && entry.revision >= revision)?.members ?? null
  const title = (key: string) => catalog.guides.find((guide) => guide.key === key)?.title ?? key
  const about = [
    guideCount(published.length),
    revised > 0 && `${revised} revised`,
    retired > 0 && `${retired} retired`,
    `reviewed for version ${catalog.reviewedApp}`,
    catalog.publishedAt && `published ${formatDay(catalog.publishedAt)}`,
  ].filter(Boolean).join(', ')
  const groups = catalog.categories
    .map((category) => ({ ...category, guides: published.filter((guide) => guide.category === category.key) }))
    .filter((category) => category.guides.length > 0)
  const summaryOf = (guides: ExploreGuide[]) => {
    const most = Math.max(0, ...guides.map((guide) => opened(guide.key, guide.revision) ?? 0))
    if (!counts) return `${guideCount(guides.length)} · member counts not available`
    return `${guideCount(guides.length)} · ${most > 0 ? `opened by up to ${most} members` : `${guides.length === 1 ? '' : 'each '}opened by fewer than 5 members`}`
  }
  const history = [...catalog.history].sort((a, b) => b.revision - a.revision)
  return (
    <AdminWorkspaceLayout section="explore" title="Explore Show Tracker" description="Short guides to the app. Counts only: no member's reading is shown.">
      <div className="admin-directory-page">
        <AvailableTo feature="explore" available={available} />

        <h3 className="admin-section-title">Guides</h3>
        {published.length === 0
          ? <p className="admin-card-lede">No guide is published, so Explore Show Tracker is hidden from members whatever the setting.</p>
          : (
            <>
              <p className="admin-card-lede">
                {about}.{counts && ` Counts are out of ${counts.members} ${counts.members === 1 ? 'member' : 'members'}.`}
              </p>
              <ul className="admin-cards">
                {groups.map((group) => (
                  <li key={group.key}>
                    <Disclosure as="h4" title={group.title} summary={summaryOf(group.guides)}>
                      <table className="admin-runs">
                        <caption className="sr-only">{group.title}: members who opened each guide</caption>
                        <thead><tr><th scope="col">Guide</th><th scope="col">Opened by</th></tr></thead>
                        <tbody>
                          {group.guides.map((guide) => (
                            <tr key={guide.key}>
                              <td>{[guide.title, guide.audience === 'admin' && 'administrators only', guide.revision > 1 && `revision ${guide.revision}`].filter(Boolean).join(' · ')}</td>
                              <td>{counts ? opened(guide.key, guide.revision) ?? 'Fewer than 5' : 'Not available'}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </Disclosure>
                  </li>
                ))}
              </ul>
            </>
          )}

        {history.length > 0 && (
          <>
            <h3 className="admin-section-title">Publication history</h3>
            <ul className="admin-cards">
              {history.map((entry) => (
                <li key={entry.revision}>
                  <Disclosure as="h4" title={`${formatDay(entry.publishedAt)} · Version ${entry.app}`} summary={`${entry.summary} ${changeCounts(entry)}.`}>
                    <dl className="admin-facts">
                      <div className="contents"><dt>Revision</dt><dd>{entry.revision}</dd></div>
                      {changesOf(entry).map(({ field, label }) => (
                        <div key={field} className="contents">
                          <dt>{label}</dt>
                          <dd><ul className="admin-samples">{entry[field].map((key) => <li key={key}>{title(key)}</li>)}</ul></dd>
                        </div>
                      ))}
                    </dl>
                  </Disclosure>
                </li>
              ))}
            </ul>
          </>
        )}
      </div>
    </AdminWorkspaceLayout>
  )
}
