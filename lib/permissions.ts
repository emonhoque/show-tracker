// V2.3.6 (FT-0408, DEC-1019): what a member who is not a full administrator may administer. Client-safe. The database holds who has which permission and
// asks for it in every function and table rule (private.may, private.require_permission); everything here only decides what is offered.

export const PERMISSIONS = [
  'badges.manage', 'badges.revoke', 'artists.manage', 'artists.merge', 'releases.manage', 'venues.manage', 'venues.merge',
  'groups.manage', 'groups.delete', 'shows.manage', 'shows.recycle',
] as const
export type Permission = (typeof PERMISSIONS)[number]

export const isPermission = (value: unknown): value is Permission => PERMISSIONS.includes(value as Permission)

/** What the caller may administer. `administrator`: everything. */
export interface AdminAccess {
  administrator: boolean
  permissions: readonly Permission[]
}
export const NO_ACCESS: AdminAccess = { administrator: false, permissions: [] }

/** The answer of public.my_admin_access. Anything unexpected is no right at all; a name this version does not know is left out. */
export function adminAccessOf(value: unknown): AdminAccess {
  if (!value || typeof value !== 'object') return NO_ACCESS
  const { administrator, permissions } = value as Record<string, unknown>
  return { administrator: administrator === true, permissions: Array.isArray(permissions) ? permissions.filter(isPermission) : [] }
}

/** From the own profile as `/api/profile` answers it. */
export const profileAccess = (profile: { is_admin?: boolean; permissions?: unknown } | null | undefined): AdminAccess | null =>
  profile ? adminAccessOf({ administrator: profile.is_admin === true, permissions: profile.permissions }) : null

/** What something asks for besides being a full administrator: one permission, or any of several. */
export type NeededPermission = Permission | readonly Permission[]

export const mayWith = (access: AdminAccess | null | undefined, needed: NeededPermission): boolean =>
  Boolean(access && (access.administrator || (typeof needed === 'string' ? [needed] : needed).some((permission) => access.permissions.includes(permission))))

/** Whoever manages a kind of record answers what members report about it (private.correction_kinds in the database). */
export const CORRECTION_PERMISSIONS = ['artists.manage', 'releases.manage', 'venues.manage', 'groups.manage', 'shows.manage'] as const satisfies readonly Permission[]

export interface PermissionText {
  permission: Permission
  /** The name of the permission in the confirmation and in the audit log. */
  label: string
  /** What it allows, in a line. */
  about: string
}
export interface PermissionArea {
  id: string
  label: string
  manage: PermissionText
  /** Has wide effect, and needs the ordinary one. `short`: its name beside the area. */
  stronger?: PermissionText & { short: string }
}

/** The areas, in the order of Administration. */
export const PERMISSION_AREAS: readonly PermissionArea[] = [
  {
    id: 'shows', label: 'Shows',
    manage: { permission: 'shows.manage', label: 'Manage shows', about: 'View all shows, edit Concert Day details and manage presales.' },
    stronger: { permission: 'shows.recycle', label: 'Move shows to the recycling bin', short: 'Move to recycling bin', about: 'Remove shows from view and restore them.' },
  },
  {
    id: 'artists', label: 'Artists',
    manage: { permission: 'artists.manage', label: 'Manage artists', about: 'Edit streaming links and resolve artists with the same name.' },
    stronger: { permission: 'artists.merge', label: 'Merge and delete artists', short: 'Merge and delete', about: 'Permanently merge duplicates and delete unused artists.' },
  },
  { id: 'releases', label: 'Releases', manage: { permission: 'releases.manage', label: 'Manage releases', about: 'Edit Apple Music links and exclude releases from matching.' } },
  {
    id: 'venues', label: 'Venues',
    manage: { permission: 'venues.manage', label: 'Manage venues', about: 'Edit alternate names, region and country, guides and Passport stamps.' },
    stronger: { permission: 'venues.merge', label: 'Merge and delete venues', short: 'Merge and delete', about: 'Permanently merge duplicates and delete unused venues.' },
  },
  {
    id: 'groups', label: 'Groups',
    manage: { permission: 'groups.manage', label: 'Manage groups', about: 'Organize shows into tours and festivals, and edit festival details.' },
    stronger: { permission: 'groups.delete', label: 'Delete groups', short: 'Delete groups', about: 'Delete a group other than a festival. Its shows are kept.' },
  },
  {
    id: 'badges', label: 'Secret badges',
    manage: { permission: 'badges.manage', label: 'Manage secret badges', about: 'Create, edit and archive badges. Includes seeing badges not yet earned.' },
    stronger: { permission: 'badges.revoke', label: 'Revoke secret badges', short: 'Revoke badges', about: 'Revoke a badge from every holder and reactivate it.' },
  },
]

/** What no permission gives. */
export const RESERVED = 'Access Management, the audit log, permanently deleting shows, postponing, cancelling or moving shows, venue time zones, deleting festivals, automatic release matching, artist popularity imports, and badge reviews and recalculation.'

/** Starting points for the switches. They are not stored: what counts is what is saved. */
export const PERMISSION_SETS: readonly { label: string; permissions: readonly Permission[] }[] = [
  { label: 'Catalog', permissions: ['artists.manage', 'releases.manage', 'venues.manage', 'groups.manage'] },
  { label: 'Shows only', permissions: ['shows.manage'] },
  { label: 'Secret badges only', permissions: ['badges.manage'] },
]

const TEXTS = new Map<Permission, PermissionText>(PERMISSION_AREAS.flatMap((area) => [area.manage, ...(area.stronger ? [area.stronger] : [])]).map((text) => [text.permission, text]))
export const permissionLabel = (permission: string): string => TEXTS.get(permission as Permission)?.label ?? permission

/** The areas somebody manages, by name. */
export const areasText = (permissions: readonly string[]): string => PERMISSION_AREAS.filter(({ manage }) => permissions.includes(manage.permission)).map(({ label }) => label).join(', ')

/** The areas whose permissions can be given now: the database says which (public.admin_access_overview). */
export const grantableAreas = (grantable: readonly string[]): PermissionArea[] => PERMISSION_AREAS.filter((area) => grantable.includes(area.manage.permission))

/** These permissions in the order of the list, without what is unknown. */
export const orderedPermissions = (list: readonly string[]): Permission[] => PERMISSIONS.filter((permission) => list.includes(permission))
/** What is not saved yet for one member: only what the administrator changed, so that it can stand on a newer state without undoing somebody else's change. */
export interface PermissionDraft { add: readonly Permission[]; remove: readonly Permission[] }
/** The permissions a member will have. An additional permission goes with the ordinary one of its area. */
export function withDraft(has: readonly Permission[], draft: PermissionDraft | undefined): Permission[] {
  if (!draft) return [...has]
  const next = orderedPermissions([...has.filter((one) => !draft.remove.includes(one)), ...draft.add])
  return next.filter((one) => !PERMISSION_AREAS.some(({ manage, stronger }) => stronger?.permission === one && !next.includes(manage.permission)))
}
/** The change that leads from one list to the other; null when they are the same. */
export function permissionDraft(has: readonly Permission[], wanted: readonly Permission[]): PermissionDraft | null {
  const add = wanted.filter((one) => !has.includes(one)), remove = has.filter((one) => !wanted.includes(one))
  return add.length || remove.length ? { add, remove } : null
}
