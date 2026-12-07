// Settings categories (MAINT-08.3). The category is part of the URL (`/my-profile/settings?section=…`), so it can be
// linked, reloaded and reached with Back and Forward. No parameter means the Settings directory on phones and the
// first category from 760px. A new category is added here, in SettingsLayout's icons and in the page's panels.

export const settingsPath = '/my-profile/settings'

export const settingsSections = [
  { id: 'account', label: 'Account', summary: 'Profile, username, bio and sign out' },
  { id: 'appearance', label: 'Appearance', summary: 'Theme and light or dark mode' },
  { id: 'privacy', label: 'Privacy', summary: 'Expense amount visibility' },
  /** Listed for administrators only. Visibility is not authorization: every destination checks on the server. */
  { id: 'administration', label: 'Administration', summary: 'Registration, invitations and secret badges', adminOnly: true },
] as const

export const administrationSections = [
  { id: 'registration', label: 'Registration settings', summary: 'Choose who can create a Show Tracker account.', href: '/my-profile/settings/registration' },
  { id: 'invitations', label: 'Invitations', summary: 'Invite members and approve access to their historical show records.', href: '/my-profile/invitations/admin' },
  { id: 'secret-badges', label: 'Secret badges', summary: 'Create and maintain secret artist badges.', href: '/my-profile/badges/admin' },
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
  return section ? `${settingsPath}?section=${section}` : settingsPath
}
