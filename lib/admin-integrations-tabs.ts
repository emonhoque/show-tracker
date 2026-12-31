// FT-0317: the tabs of Integrations & Jobs and their address. Pure and client-safe. The tab lives in the address
// (?tab=discord) so a tab can be linked and survives a reload; Overview is the default and has no parameter.
export const INTEGRATION_TABS = ['overview', 'music', 'discord', 'system', 'alerts'] as const
export type IntegrationTab = (typeof INTEGRATION_TABS)[number]

export const INTEGRATION_TAB_LABELS: Record<IntegrationTab, string> = { overview: 'Overview', music: 'Music', discord: 'Discord', system: 'System', alerts: 'Alerts' }

export const INTEGRATIONS_PATH = '/profile/settings/admin/integrations'

/** The tab an address names; anything else (no tab, an unknown tab, several) is Overview. */
export function integrationTabFromSearch(value: string | null | undefined): IntegrationTab {
  return INTEGRATION_TABS.find((tab) => tab === value) ?? 'overview'
}

/** The address of a tab, keeping every other parameter. */
export function integrationTabHref(tab: IntegrationTab, search: URLSearchParams): string {
  const query = new URLSearchParams(search)
  if (tab === 'overview') query.delete('tab')
  else query.set('tab', tab)
  return INTEGRATIONS_PATH + (query.size ? `?${query}` : '')
}
