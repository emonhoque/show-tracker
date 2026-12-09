// Canonical Settings paths are shared by the persistent workspace, links and legacy redirects.

export const settingsPath = '/my-profile/settings'

export const settingsSections = [
  { id: 'account', label: 'Account', summary: 'Profile, username, bio and sign out' },
  { id: 'appearance', label: 'Appearance', summary: 'Theme and light or dark mode' },
  { id: 'privacy', label: 'Privacy', summary: 'Expense amount visibility' },
  /** Listed for administrators only. Visibility is not authorization: every destination checks on the server. */
  { id: 'administration', label: 'Administration', summary: 'Registration and members, secret badges, bulk import, artists, releases, groups and the audit log', adminOnly: true },
] as const

export const administrationSections = [
  { id: 'registration', label: 'Registration & Members', summary: 'Set registration policy, manage invitations and view registered members.', href: '/my-profile/settings/admin/registration' },
  { id: 'secret-badges', label: 'Secret badges', summary: 'Create and maintain secret artist badges.', href: '/my-profile/settings/admin/badges' },
  { id: 'bulk-import', label: 'Bulk Import', summary: 'Review and import many shows at once from a prepared package.', href: '/my-profile/settings/admin/bulk-importer' },
  { id: 'artist-management', label: 'Artist Management', summary: 'Find, link and tidy every artist, and control release tracking.', href: '/my-profile/settings/admin/artists' },
  { id: 'release-management', label: 'Release Management', summary: 'Link releases to Apple Music and control automatic matching.', href: '/my-profile/settings/admin/releases' },
  { id: 'group-management', label: 'Group Management', summary: 'Review tour, festival and other groups, and remove the ones you no longer need.', href: '/my-profile/settings/admin/groups' },
  { id: 'audit-log', label: 'Audit log', summary: 'See who changed shows, lineups, groups, artists and venues.', href: '/my-profile/settings/admin/audit' },
] as const

export type AdministrationSection = (typeof administrationSections)[number]['id']
export type SettingsSection = (typeof settingsSections)[number]['id'] | AdministrationSection

export function isAdministrationSection(value: unknown): value is AdministrationSection {
  return administrationSections.some(({ id }) => id === value)
}

export const defaultSettingsSection: SettingsSection = 'account'

export function isSettingsSection(value: unknown): value is SettingsSection {
  return settingsSections.some((section) => section.id === value) || isAdministrationSection(value)
}

export function settingsHref(section: SettingsSection | null) {
  const admin = administrationSections.find(({ id }) => id === section)
  if (admin) return admin.href
  if (section === 'administration') return `${settingsPath}/admin`
  return section ? `${settingsPath}/${section}` : settingsPath
}

export function settingsSectionFromPath(pathname: string): SettingsSection | null | undefined {
  if (pathname === settingsPath) return null
  return [...settingsSections, ...administrationSections].find(({ id }) => settingsHref(id) === pathname)?.id
}

export function isSettingsPath(pathname: string) {
  return settingsSectionFromPath(pathname) !== undefined
}

export type SettingsSearch = Record<string, string | string[] | undefined>

export const registrationTabs = ['overview', 'invitations', 'members'] as const
export type RegistrationTab = (typeof registrationTabs)[number]

export function registrationTabFromSearch({ tab, page }: SettingsSearch): RegistrationTab {
  if (tab === 'invitations' || tab === 'members') return tab
  // Older member pagination links have a page and a #members fragment but no tab.
  return tab === undefined && typeof page === 'string' && /^[1-9]\d{0,5}$/.test(page) ? 'members' : 'overview'
}

export function registrationTabHref(tab: RegistrationTab, search: URLSearchParams, page?: number) {
  const query = new URLSearchParams(search)
  if (tab === 'overview') query.delete('tab')
  else query.set('tab', tab)
  if (tab !== 'members' || page === 1) query.delete('page')
  else if (page !== undefined) query.set('page', String(page))
  return settingsHref('registration') + (query.size ? `?${query}` : '')
}

/** Drop only the retired navigation parameter; repeated pagination/filter values are preserved. */
export function settingsRedirectHref(section: SettingsSection | 'invitations' | null, search: SettingsSearch) {
  const query = new URLSearchParams()
  for (const [key, value] of Object.entries(search)) {
    if (key === 'section') continue
    for (const item of Array.isArray(value) ? value : value === undefined ? [] : [value]) query.append(key, item)
  }
  if (section === 'invitations') query.set('tab', 'invitations')
  return settingsHref(section === 'invitations' ? 'registration' : section) + (query.size ? `?${query}` : '')
}

export function legacySettingsSection(value: unknown): SettingsSection | 'invitations' | null {
  if (value === 'community-profile') return 'account'
  if (value === 'invitations') return value
  return isSettingsSection(value) ? value : null
}
