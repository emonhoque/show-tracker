// Canonical Settings paths are shared by the persistent workspace, links and legacy redirects.

import { CORRECTION_PERMISSIONS, mayWith, type AdminAccess, type NeededPermission } from '@/lib/permissions'

export const settingsPath = '/profile/settings'

export const settingsSections = [
  { id: 'account', label: 'Account', summary: 'Your profile, email and sign out' },
  { id: 'appearance', label: 'Appearance', summary: 'Theme and light or dark' },
  { id: 'notifications', label: 'Notifications', summary: 'What you hear about, and when' },
  { id: 'privacy', label: 'Privacy', summary: 'Your spending, your name and legal' },
  { id: 'calendar', label: 'Calendar', summary: 'Your Going shows in your calendar' },
  /** The id and address stay from when it was only about offline use. */
  { id: 'offline', label: 'This app', summary: 'Offline use, installing and updates' },
  { id: 'features', label: 'Features', summary: 'What you use, and what you hide' },
  /** A quiet line beside Sign out once the member has sent one (V2.3.6, FT-0408). */
  { id: 'your-corrections', label: 'Your corrections', summary: 'Corrections you’ve suggested' },
  /** Listed for whoever may administer something. Visibility is not authorization: every destination checks on the server. */
  { id: 'administration', label: 'Administration', summary: 'Shows, members, integrations and more' },
] as const

/** MAINT-22 (22E): the Administration categories, in order. Their headings are labels, never collapsible. */
export const administrationGroups = [
  { id: 'content', label: 'Content management' },
  { id: 'community', label: 'Community' },
  { id: 'system', label: 'System' },
] as const
export type AdministrationGroup = (typeof administrationGroups)[number]['id']

// Navigation labels are short (MAINT-22, 22E); each page keeps its full title. Ids and URLs never change with a label.
// `permission`: whoever holds it, or one of several, may open the entry too (V2.3.6, FT-0408). Without one it is for full administrators. The list, the check of the page
// (lib/settings-admin.server.ts) and the frame all read this line, so they cannot disagree.
export const administrationSections = [
  { id: 'corrections', group: 'content', label: 'Corrections', summary: 'Review corrections suggested by members.', href: '/profile/settings/admin/corrections', permission: CORRECTION_PERMISSIONS },
  { id: 'show-management', group: 'content', label: 'Shows', summary: 'Find, review and edit every show.', href: '/profile/settings/admin/shows', permission: 'shows.manage' },
  { id: 'artist-management', group: 'content', label: 'Artists', summary: 'Link, tidy and track artists.', href: '/profile/settings/admin/artists', permission: 'artists.manage' },
  { id: 'release-management', group: 'content', label: 'Releases', summary: 'Tracked releases and Apple Music links.', href: '/profile/settings/admin/releases', permission: 'releases.manage' },
  { id: 'venue-management', group: 'content', label: 'Venues', summary: 'Edit venues and review duplicates.', href: '/profile/settings/admin/venues', permission: 'venues.manage' },
  { id: 'group-management', group: 'content', label: 'Groups', summary: 'Tours, festivals and other groups.', href: '/profile/settings/admin/groups', permission: 'groups.manage' },
  { id: 'bulk-import', group: 'content', label: 'Import & Export', summary: 'Import shows, and edit lists outside the app.', href: '/profile/settings/admin/bulk-importer' },
  { id: 'registration', group: 'community', label: 'Registration & Members', summary: 'Who can join, invitations and members.', href: '/profile/settings/admin/registration' },
  { id: 'access', group: 'community', label: 'Access Management', summary: 'Feature availability and administrative access.', href: '/profile/settings/admin/access' },
  { id: 'explore', group: 'community', label: 'Explore Show Tracker', summary: 'Guide revisions and how many members explored them.', href: '/profile/settings/admin/explore' },
  { id: 'studio', group: 'community', label: 'Studio', summary: 'Photo limits, storage and deleted photos.', href: '/profile/settings/admin/studio' },
  { id: 'secret-badges', group: 'community', label: 'Secret Badges', summary: 'Secret artist badges.', href: '/profile/settings/admin/badges', permission: 'badges.manage' },
  { id: 'integrations', group: 'system', label: 'Integrations & Jobs', summary: 'Spotify, Apple Music, Discord and background jobs.', href: '/profile/settings/admin/integrations' },
  { id: 'data-management', group: 'system', label: 'Data Management', summary: 'The health of your catalog and feature usage.', href: '/profile/settings/admin/data' },
  { id: 'infrastructure', group: 'system', label: 'Infrastructure', summary: 'How much of Supabase and Vercel is used.', href: '/profile/settings/admin/infrastructure' },
  { id: 'audit-log', group: 'system', label: 'Audit Log', summary: 'Who changed what, and when.', href: '/profile/settings/admin/audit' },
] as const

export type AdministrationSection = (typeof administrationSections)[number]['id']

/** The permission that opens an entry besides being a full administrator (or one of several); null when none does. */
export function sectionPermission(section: AdministrationSection): NeededPermission | null {
  const entry = administrationSections.find(({ id }) => id === section)
  return entry && 'permission' in entry ? entry.permission : null
}

/** Whether this person may open the entry. */
export function mayOpenSection(access: AdminAccess | null | undefined, section: AdministrationSection): boolean {
  if (access?.administrator) return true
  const permission = sectionPermission(section)
  return permission !== null && mayWith(access, permission)
}

/** The entries this person may open, in order. */
export const administrationFor = (access: AdminAccess | null | undefined) => administrationSections.filter(({ id }) => mayOpenSection(access, id))

/** The destinations of each category this person may open, in order, without a category that has none. */
export function administrationByGroup(access: AdminAccess | null | undefined) {
  const sections = administrationFor(access)
  return administrationGroups.map((group) => ({ ...group, sections: sections.filter((section) => section.group === group.id) })).filter((group) => group.sections.length > 0)
}
export type SettingsSection = (typeof settingsSections)[number]['id'] | AdministrationSection

export function isAdministrationSection(value: unknown): value is AdministrationSection {
  return administrationSections.some(({ id }) => id === value)
}

export const defaultSettingsSection: SettingsSection = 'account'

export function isSettingsSection(value: unknown): value is SettingsSection {
  return settingsSections.some((section) => section.id === value) || isAdministrationSection(value)
}

/** Where Administration opens beside its sidebar: this person's first entry. */
export const firstAdministrationSection = (access: AdminAccess | null | undefined): AdministrationSection => administrationFor(access)[0]?.id ?? 'show-management'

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

/** The views of Import & Export (V2.2.5); the AI Importer is the plain address. */
export const importExportViews = ['ai', 'import', 'export', 'history'] as const
export type ImportExportView = (typeof importExportViews)[number]
export const importExportViewFromSearch = ({ view }: SettingsSearch): ImportExportView => importExportViews.find((known) => known === view) ?? 'ai'
export const importExportHref = (view: ImportExportView) => settingsHref('bulk-import') + (view === 'ai' ? '' : `?view=${view}`)

export const registrationTabs = ['overview', 'invitations', 'members', 'appeals'] as const
export type RegistrationTab = (typeof registrationTabs)[number]

export function registrationTabFromSearch({ tab, page }: SettingsSearch): RegistrationTab {
  if (tab === 'invitations' || tab === 'members' || tab === 'appeals') return tab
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
