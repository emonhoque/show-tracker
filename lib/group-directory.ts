// MAINT-18 (18E): the Group Management directory model. Pure and client-safe; nothing here reads or writes data.
// A group is a display and navigation container: removing one keeps every show (the foreign key sets the show's group
// to none), so attendance, RSVPs, expenses and achievements are untouched.
import { looseKey } from '@/lib/loose-key'
import { SERIES_TYPES, type SeriesType } from '@/lib/types'

export interface DirectoryGroup {
  id: string
  slug: string | null
  name: string
  type: SeriesType | null
  description: string | null
  artwork_url: string | null
  show_count: number
  /** Distinct stored cities of its shows, sorted: what the search matches. */
  cities: string[]
  /** The same places as they are written everywhere (lib/place-label.ts): what the row shows. */
  places: string[]
  /** First and last show day (Eastern calendar day, YYYY-MM-DD); null for an empty group. */
  first_date: string | null
  last_date: string | null
}

export const GROUP_TYPE_FILTERS = [...SERIES_TYPES, 'none'] as const
export type GroupTypeFilter = (typeof GROUP_TYPE_FILTERS)[number]
export const GROUP_TYPE_LABELS: Record<GroupTypeFilter, string> = { tour: 'Tour', festival: 'Festival', other: 'Other', none: 'No type' }

export const GROUP_SIZE_FILTERS = ['single', 'empty'] as const
export type GroupSizeFilter = (typeof GROUP_SIZE_FILTERS)[number]
export const GROUP_SIZE_LABELS: Record<GroupSizeFilter, string> = { single: 'Single show', empty: 'Empty' }

/** What an address asks for, e.g. ?size=empty from Data Management. */
export function groupsStart(params: URLSearchParams): { types: ReadonlySet<GroupTypeFilter>; sizes: ReadonlySet<GroupSizeFilter> } {
  return {
    types: new Set(GROUP_TYPE_FILTERS.filter((type) => params.getAll('type').includes(type))),
    sizes: new Set(GROUP_SIZE_FILTERS.filter((size) => params.getAll('size').includes(size))),
  }
}

export const GROUP_SORTS = ['name', 'shows', 'recent'] as const
export type GroupSort = (typeof GROUP_SORTS)[number]
export const GROUP_SORT_LABELS: Record<GroupSort, string> = { name: 'Name A–Z', shows: 'Most shows', recent: 'Latest show' }

const compareName = (a: DirectoryGroup, b: DirectoryGroup) =>
  a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }) || a.id.localeCompare(b.id)

export function sortGroups(groups: readonly DirectoryGroup[], sort: GroupSort): DirectoryGroup[] {
  const copy = [...groups]
  if (sort === 'shows') return copy.sort((a, b) => b.show_count - a.show_count || compareName(a, b))
  // Empty groups have no date; they sort after every dated group.
  if (sort === 'recent') return copy.sort((a, b) => (b.last_date ?? '').localeCompare(a.last_date ?? '') || compareName(a, b))
  return copy.sort(compareName)
}

/**
 * Type filters match any chosen type; size filters match any chosen size; the two kinds together narrow the list.
 * Search covers the name and the cities.
 */
export function filterGroups(
  groups: readonly DirectoryGroup[],
  { search, types, sizes }: { search: string; types: ReadonlySet<GroupTypeFilter>; sizes: ReadonlySet<GroupSizeFilter> },
): DirectoryGroup[] {
  const needle = looseKey(search)
  return groups.filter((group) => {
    if (needle && !looseKey(`${group.name} ${group.cities.join(' ')}`).includes(needle)) return false
    if (types.size > 0 && !types.has(group.type ?? 'none')) return false
    if (sizes.size > 0 && !(sizes.has('single') && group.show_count === 1) && !(sizes.has('empty') && group.show_count === 0)) return false
    return true
  })
}

export const showCountText = (count: number) => `${count} ${count === 1 ? 'show' : 'shows'}`

/** The one confirmation for removing groups: every group with its show count and the total, in the order chosen. */
export function removalSummary(groups: readonly Pick<DirectoryGroup, 'id' | 'name' | 'show_count'>[]) {
  return { groups: groups.map(({ id, name, show_count }) => ({ id, name, show_count })), shows: groups.reduce((sum, group) => sum + group.show_count, 0) }
}

export interface RemovalOutcome { id: string; name: string; ok: boolean; error?: string }

/**
 * Removes groups one at a time through the established removal (`remove` is DELETE /api/series/[id]) and reports each
 * group's own result. A failure never stops the rest and never hides an earlier success.
 */
export async function removeGroups(
  groups: readonly Pick<DirectoryGroup, 'id' | 'name'>[],
  remove: (id: string) => Promise<{ ok: boolean; error?: string }>,
): Promise<RemovalOutcome[]> {
  const outcomes: RemovalOutcome[] = []
  for (const group of groups) {
    try {
      const result = await remove(group.id)
      outcomes.push({ id: group.id, name: group.name, ok: result.ok, ...(result.ok ? {} : { error: result.error || 'Could not remove the group.' }) })
    } catch {
      outcomes.push({ id: group.id, name: group.name, ok: false, error: 'Could not reach Show Tracker.' })
    }
  }
  return outcomes
}
