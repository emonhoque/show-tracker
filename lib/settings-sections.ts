// Canonical Settings paths are shared by the persistent workspace, links and legacy redirects.

export const settingsPath = '/profile/settings'

export const settingsSections = [
  { id: 'account', label: 'Account', summary: 'Profile, bio, pronouns, the welcome tour, installing the app and sign out' },
  { id: 'appearance', label: 'Appearance', summary: 'Theme and light or dark mode' },
  { id: 'notifications', label: 'Notifications', summary: 'What reaches your Notification Center and devices, quiet hours and reminders' },
  { id: 'privacy', label: 'Privacy', summary: 'Expense visibility and your name on show artwork and Discord reminders' },
  { id: 'calendar', label: 'Calendar', summary: 'Keep your Going shows in your own calendar app' },
  /** Listed for administrators only. Visibility is not authorization: every destination checks on the server. */
  { id: 'administration', label: 'Administration', summary: 'Shows, artists, releases, venues, groups, members, badges, integrations, data and the audit log', adminOnly: true },
] as const

/** MAINT-22 (22E): the Administration categories, in order. Their headings are labels, never collapsible. */
export const administrationGroups = [
  { id: 'content', label: 'Content management' },
  { id: 'community', label: 'Community' },
  { id: 'system', label: 'System' },
] as const
export type AdministrationGroup = (typeof administrationGroups)[number]['id']

// Navigation labels are short (MAINT-22, 22E); each page keeps its full title. Ids and URLs never change with a label.
export const administrationSections = [
  { id: 'show-management', group: 'content', label: 'Shows', summary: 'Find, review and edit every show, past and upcoming.', href: '/profile/settings/admin/shows' },
  { id: 'artist-management', group: 'content', label: 'Artists', summary: 'Find, link and tidy every artist, and control release tracking.', href: '/profile/settings/admin/artists' },
  { id: 'release-management', group: 'content', label: 'Releases', summary: 'Browse tracked releases, inspect Spotify metadata and manage Apple Music links.', href: '/profile/settings/admin/releases' },
  { id: 'venue-management', group: 'content', label: 'Venues', summary: 'Edit venues, record alternative names and review possible duplicates.', href: '/profile/settings/admin/venues' },
  { id: 'group-management', group: 'content', label: 'Groups', summary: 'Review tour, festival and other groups, and remove the ones you no longer need.', href: '/profile/settings/admin/groups' },
  { id: 'bulk-import', group: 'content', label: 'Bulk Import', summary: 'Review and import many shows at once from a prepared package.', href: '/profile/settings/admin/bulk-importer' },
  { id: 'registration', group: 'community', label: 'Registration & Members', summary: 'Set registration policy, manage invitations and view registered members.', href: '/profile/settings/admin/registration' },
  { id: 'secret-badges', group: 'community', label: 'Secret Badges', summary: 'Create and maintain secret artist badges.', href: '/profile/settings/admin/badges' },
  { id: 'integrations', group: 'system', label: 'Integrations & Jobs', summary: 'See Spotify, Apple Music and background jobs, and set up and follow the Discord bots.', href: '/profile/settings/admin/integrations' },
  { id: 'data-management', group: 'system', label: 'Data Management', summary: 'Review data health: counts, possible duplicates and missing information.', href: '/profile/settings/admin/data' },
  { id: 'audit-log', group: 'system', label: 'Audit Log', summary: 'See who changed shows, lineups, groups, artists and venues.', href: '/profile/settings/admin/audit' },
] as const

export type AdministrationSection = (typeof administrationSections)[number]['id']

/** The destinations of each category, in order. */
export function administrationByGroup() {
  return administrationGroups.map((group) => ({ ...group, sections: administrationSections.filter((section) => section.group === group.id) }))
}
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
