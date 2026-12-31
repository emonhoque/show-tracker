// The two views of Data Management and their address, as in Integrations & Jobs (lib/admin-integrations-tabs.ts): the catalog is the plain address. Pure and client-safe.
export const DATA_TABS = ['catalog', 'usage'] as const
export type DataTab = (typeof DATA_TABS)[number]
export const DATA_TAB_LABELS: Record<DataTab, string> = { catalog: 'Catalog', usage: 'Feature usage' }

export const dataTabFromSearch = (value: string | null | undefined): DataTab => DATA_TABS.find((tab) => tab === value) ?? 'catalog'
export function dataTabHref(tab: DataTab, search: URLSearchParams): string {
  const query = new URLSearchParams(search)
  if (tab === 'catalog') query.delete('tab')
  else query.set('tab', tab)
  return '/profile/settings/admin/data' + (query.size ? `?${query}` : '')
}
