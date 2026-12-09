// Canonical Settings paths are shared by the persistent workspace, links and legacy redirects.

export const settingsPath = '/my-profile/settings'

export const settingsSections = [
  { id: 'account', label: 'Account', summary: 'Profile, username, bio and sign out' },
  { id: 'appearance', label: 'Appearance', summary: 'Theme and light or dark mode' },
  { id: 'privacy', label: 'Privacy', summary: 'Expense amount visibility' },
  /** Listed for administrators only. Visibility is not authorization: every destination checks on the server. */
  { id: 'administration', label: 'Administration', summary: 'Registration, invitations, secret badges, bulk import and the audit log', adminOnly: true },
] as const

export const administrationSections = [
  { id: 'registration', label: 'Registration settings', summary: 'Choose who can create a Show Tracker account.', href: '/my-profile/settings/admin/registration' },
  { id: 'invitations', label: 'Invitations', summary: 'Invite members and approve access to their historical show records.', href: '/my-profile/settings/admin/invitations' },
  { id: 'secret-badges', label: 'Secret badges', summary: 'Create and maintain secret artist badges.', href: '/my-profile/settings/admin/badges' },
  { id: 'bulk-import', label: 'Bulk Import', summary: 'Review and import many shows at once from a prepared package.', href: '/my-profile/settings/admin/bulk-importer' },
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

/** Drop only the retired navigation parameter; repeated pagination/filter values are preserved. */
export function settingsRedirectHref(section: SettingsSection | null, search: SettingsSearch) {
  const query = new URLSearchParams()
  for (const [key, value] of Object.entries(search)) {
    if (key === 'section') continue
    for (const item of Array.isArray(value) ? value : value === undefined ? [] : [value]) query.append(key, item)
  }
  return settingsHref(section) + (query.size ? `?${query}` : '')
}

export function legacySettingsSection(value: unknown): SettingsSection | null {
  if (value === 'community-profile') return 'account'
  return isSettingsSection(value) ? value : null
}
