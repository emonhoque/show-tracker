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
  /** The name of the switch and of the permission in the audit log. */
  label: string
  /** What the person can do then, as an end of "Can …". */
  can: string
  /** What the person then sees that members do not. */
  sees?: string
}
export interface PermissionArea {
  id: string
  label: string
  manage: PermissionText
  /** Has wide effect, and needs the ordinary one. */
  stronger?: PermissionText
  /** What stays with full administrators, where somebody could expect otherwise. */
  not?: string
}

/** The areas, in the order of Administration. */
export const PERMISSION_AREAS: readonly PermissionArea[] = [
  {
    id: 'shows', label: 'Shows',
    manage: { permission: 'shows.manage', label: 'Manage shows', can: 'see the list of every show with what is missing, write the Concert Day details, and change or cancel presales other members added' },
    stronger: { permission: 'shows.recycle', label: 'Recycle shows', can: 'move any show into the recycling bin, where members no longer see it, and put it back' },
    not: 'Deleting for good, and postponing, cancelling or moving a show, stay with full administrators.',
  },
  {
    id: 'artists', label: 'Artists',
    manage: { permission: 'artists.manage', label: 'Manage artists', can: 'link artists to Spotify, Apple Music and SoundCloud, take a link away, say that an artist is not on a service, and answer questions about artists of the same name' },
    stronger: { permission: 'artists.merge', label: 'Merge artists', can: 'merge two artists into one for good, and delete an artist nothing uses' },
    not: 'Importing popularity stays with full administrators.',
  },
  {
    id: 'releases', label: 'Releases',
    manage: { permission: 'releases.manage', label: 'Manage releases', can: 'link releases to Apple Music, change or remove those links, and stop a release from being searched automatically' },
    not: 'Automatic matching stays with full administrators.',
  },
  {
    id: 'venues', label: 'Venues',
    manage: { permission: 'venues.manage', label: 'Manage venues', can: 'change the other names, region and country of venues, how to get there and get in, and their Passport stamps' },
    stronger: { permission: 'venues.merge', label: 'Merge venues', can: 'merge two venues into one for good, and delete a venue no show uses' },
    not: 'Time zones, which move the times of past shows, and who is shown the guides stay with full administrators.',
  },
  {
    id: 'groups', label: 'Groups',
    manage: { permission: 'groups.manage', label: 'Manage groups', can: 'put existing shows into tours and festivals and take them out, and change the look and information of a festival' },
    stronger: { permission: 'groups.delete', label: 'Delete groups', can: 'delete a group; its shows stay' },
    not: 'Festivals are deleted by full administrators only: members’ expenses for the whole festival go with them.',
  },
  {
    id: 'badges', label: 'Secret badges',
    manage: { permission: 'badges.manage', label: 'Manage secret badges', can: 'create secret badges, change, archive and restore them, and delete one nobody was awarded', sees: 'all secret badges, also those they have not earned' },
    stronger: { permission: 'badges.revoke', label: 'Revoke secret badges', can: 'take a secret badge away from everybody who has it, and reactivate it' },
    not: 'Held badges and recalculating stay with full administrators.',
  },
]

/** Starting points for the switches. They are not stored: what counts is the switches somebody saves. */
export const PERMISSION_SETS: readonly { label: string; permissions: readonly Permission[] }[] = [
  { label: 'Secret badges', permissions: ['badges.manage'] },
  { label: 'Catalog', permissions: ['artists.manage', 'releases.manage', 'venues.manage', 'groups.manage'] },
  { label: 'Shows', permissions: ['shows.manage'] },
]

const TEXTS = new Map<Permission, PermissionText>(PERMISSION_AREAS.flatMap((area) => [area.manage, ...(area.stronger ? [area.stronger] : [])]).map((text) => [text.permission, text]))
export const permissionLabel = (permission: string): string => TEXTS.get(permission as Permission)?.label ?? permission

/** What somebody can do and see with these permissions, in sentences, as it is said before it is saved. */
export function accessSentences(permissions: readonly Permission[]): string[] {
  const texts = PERMISSIONS.filter((permission) => permissions.includes(permission)).flatMap((permission) => TEXTS.get(permission) ?? [])
  return [...texts.map(({ can }) => `Can ${can}.`), ...texts.flatMap(({ sees }) => (sees ? [`Sees ${sees}.`] : []))]
}

/** The areas in words, with the stronger permission where somebody has it: "Secret badges (also revoke), Venues". */
export function areasText(permissions: readonly string[]): string {
  return PERMISSION_AREAS.filter(({ manage }) => permissions.includes(manage.permission))
    .map(({ label, stronger }) => (stronger && permissions.includes(stronger.permission) ? `${label} (also ${stronger.label.split(' ')[0].toLowerCase()})` : label)).join(', ')
}

/** The areas whose permissions can be given now: the database says which (public.admin_access_overview). */
export const grantableAreas = (grantable: readonly string[]): PermissionArea[] => PERMISSION_AREAS.filter((area) => grantable.includes(area.manage.permission))
