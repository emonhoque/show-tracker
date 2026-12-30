// The seven kinds of people the administration checks are made as (planning: V2.3.6, "who may do what"). Synthetic accounts.
import { seedMembers } from './synthetic-members.mjs'

const id = (n) => `efac0000-0000-4000-8000-${String(n).padStart(12, '0')}`
export const ACCESS = { admin: id(1), second: id(2), member: id(3), suspended: id(4), other: id(5), manager: id(6), stronger: id(7) }

/** Another area's delegate has every permission of the other areas, so that a mixed-up name would show. */
export const ALL_PERMISSIONS = ['badges.manage', 'badges.revoke', 'artists.manage', 'artists.merge', 'releases.manage', 'venues.manage', 'venues.merge', 'groups.manage', 'groups.delete', 'shows.manage', 'shows.recycle']
export const areaOf = (permission) => permission.split('.')[0]
export const STRONGER = ['badges.revoke', 'artists.merge', 'venues.merge', 'groups.delete', 'shows.recycle']

export async function seedAccessRoles(db) {
  await db.exec('alter table auth.users add column if not exists banned_until timestamptz')
  await seedMembers(db, Object.entries(ACCESS).map(([name, user]) => ({ id: user, email: `access-${name}@example.test`, name: `Access ${name}` })), [ACCESS.admin, ACCESS.second])
  await db.query("update auth.users set banned_until = now() + interval '30 days' where id = $1", [ACCESS.suspended])
}

/** Gives `user` exactly these permissions, as the database's owner. */
export async function holdPermissions(db, user, permissions) {
  await db.query('delete from private.admin_permissions where user_id = $1', [user])
  for (const permission of permissions) await db.query('insert into private.admin_permissions (user_id, permission, given_by) values ($1, $2, $3)', [user, permission, ACCESS.admin])
}

/** For the area of `permission`: the ordinary right, the ordinary and the stronger one, everything of all other areas, and a suspended member with all rights. */
export async function setAreaDelegates(db, permission) {
  const area = areaOf(permission), own = ALL_PERMISSIONS.filter((p) => areaOf(p) === area)
  await holdPermissions(db, ACCESS.manager, own.filter((p) => !STRONGER.includes(p)))
  await holdPermissions(db, ACCESS.stronger, own)
  await holdPermissions(db, ACCESS.other, ALL_PERMISSIONS.filter((p) => areaOf(p) !== area))
  await holdPermissions(db, ACCESS.suspended, ALL_PERMISSIONS)
}

/** Whether this person passes the check of `rule` ('administrator' or a permission), after setAreaDelegates for its area. */
export function mayPass(person, rule) {
  if (person === 'admin') return true
  if (rule === 'administrator') return false
  return person === 'stronger' || (person === 'manager' && !STRONGER.includes(rule))
}
