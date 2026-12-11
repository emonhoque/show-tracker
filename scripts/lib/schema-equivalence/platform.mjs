// What counts as platform state in a catalog snapshot, written once and used by both the application scope (snapshot.mjs) and the
// comparison policies (policies.mjs). Every entry here is a NAMED platform object, never a pattern that an application object could
// also satisfy: an extension, event trigger, ACL grantee or function that is not listed stays in the application scope and is
// compared, so it cannot hide there. Pure: no database access.

/** Extensions installed by the Supabase platform image. The application requires only pgcrypto, uuid-ossp and unaccent. */
export const PLATFORM_EXTENSIONS = new Set(['pg_stat_statements', 'supabase_vault', 'pg_graphql', 'pg_net', 'pg_cron', 'pgsodium', 'plpgsql'])

/** Event triggers installed by the platform: name -> the function each must call and the owner it must have. */
export const PLATFORM_EVENT_TRIGGERS = new Map([
  ['ensure_rls', { fn: 'rls_auto_enable', owners: ['postgres', 'supabase_admin'] }],
  ['issue_graphql_placeholder', { fn: 'set_graphql_placeholder', owners: ['supabase_admin'] }],
  ['issue_pg_cron_access', { fn: 'grant_pg_cron_access', owners: ['supabase_admin'] }],
  ['issue_pg_graphql_access', { fn: 'grant_pg_graphql_access', owners: ['supabase_admin'] }],
  ['issue_pg_net_access', { fn: 'grant_pg_net_access', owners: ['supabase_admin'] }],
  ['pgrst_ddl_watch', { fn: 'pgrst_ddl_watch', owners: ['supabase_admin'] }],
  ['pgrst_drop_watch', { fn: 'pgrst_drop_watch', owners: ['supabase_admin'] }],
])

/** Roles that exist only inside the platform. A grant to one of them on the `public` schema is platform wiring (hosted adds supabase_auth_admin). */
export const PLATFORM_GRANTEES = new Set(['supabase_admin', 'supabase_auth_admin', 'supabase_storage_admin', 'supabase_realtime_admin', 'supabase_replication_admin',
  'supabase_read_only_user', 'supabase_etl_admin', 'dashboard_user', 'authenticator', 'pgbouncer'])

/** Roles that reach the application from outside. Anything granted to them, or to PUBLIC (empty grantee), is an exposure. */
export const EXPOSED_GRANTEES = new Set(['', 'anon', 'authenticated'])

/** True when an event trigger row is exactly one of the named platform event triggers: same name, same function, an expected owner. */
export function isPlatformEventTrigger(key, payload) {
  const rule = PLATFORM_EVENT_TRIGGERS.get(key)
  if (!rule) return false
  const f = Object.fromEntries(payload.split('|').map((p) => { const i = p.indexOf('='); return [p.slice(0, i), p.slice(i + 1)] }))
  return f.fn === rule.fn && rule.owners.includes(f.owner)
}

/** The grantee of an aclitem `grantee=privileges/grantor` (empty for PUBLIC). */
export const aclGrantee = (item) => { const i = item.indexOf('='); return i < 0 ? item : item.slice(0, i) }

/** Splits a payload into its leading `name=value` fields and its free-text tail (`cmt=...`, always the last field). */
export function splitPayload(payload) {
  const i = payload.indexOf('|cmt=')
  const head = i < 0 ? payload : payload.slice(0, i)
  const tail = i < 0 ? '' : payload.slice(i)
  const fields = head.split('|').map((p) => { const k = p.indexOf('='); return k < 0 ? [p, ''] : [p.slice(0, k), p.slice(k + 1)] })
  return { fields, tail }
}

/** The payload with the named leading fields removed. Used to ask "is everything else identical?". */
export function withoutFields(payload, names) {
  const { fields, tail } = splitPayload(payload)
  return fields.filter(([k]) => !names.includes(k)).map(([k, v]) => `${k}=${v}`).join('|') + tail
}

export function fieldValue(payload, name) {
  const hit = splitPayload(payload).fields.find(([k]) => k === name)
  return hit ? hit[1] : undefined
}

/** The ACL of a row: undefined when the row has none, null for the default ACL (NULL), else the aclitems. */
export function aclList(payload) {
  const v = fieldValue(payload, 'acl')
  if (v === undefined) return undefined
  if (v === 'NULL') return null
  return v === '' ? [] : v.split(',')
}
