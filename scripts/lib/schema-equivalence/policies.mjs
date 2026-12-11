// Comparison policies: which differences between two catalogs are intentional, and why. A difference that no rule covers fails the
// comparison (compare.mjs), and a rule that covers nothing is reported as unused, so this file cannot silently grow stale.
//
// Every rule carries a reason and the record that decided it. Nothing here is a blanket "ignore the section".

const field = (payload, name) => payload.split('|').find((p) => p.startsWith(`${name}=`))
/** True when a changed function differs in its text but not in its code once comments and whitespace are removed. */
const commentOnly = (d) => d.kind === 'changed' && field(d.left, 'def_md5') !== field(d.right, 'def_md5') && field(d.left, 'code_md5') === field(d.right, 'code_md5')

/**
 * Differences between ANY two Postgres hosts of the same major version (a local Supabase stack, a hosted project, a scratch database
 * in the same cluster). They concern platform state that the repository does not own and that explicit object privileges make
 * irrelevant to application objects (DATABASE.md section 2, "Default privileges: local versus hosted").
 */
export const PLATFORM_RULES = ([
  { id: 'platform-default-privileges', sec: 'defacl', reason: 'default privileges are platform and environment state; every application object carries explicit ACLs (DEC-081)', ref: 'DATABASE.md section 2' },
  { id: 'platform-event-triggers', sec: 'eventtrigger', key: /^(issue_|pgrst_|ensure_rls$|set_graphql)/, reason: 'event triggers installed by the platform (PostgREST, graphql, extension access, automatic RLS)', ref: 'DATABASE.md section 3' },
  { id: 'platform-database-settings', sec: 'dbsetting', reason: 'role and database settings are platform state (timeouts, search paths); the importer target identity is a deliberate local setting', ref: 'DATABASE.md section 5.4' },
  { id: 'platform-publication', sec: 'publication', key: 'supabase_realtime', reason: 'the realtime publication is created by the platform and publishes no application table', ref: 'DATABASE.md section 1' },
  { id: 'platform-extensions', sec: 'extension', key: /^(pg_stat_statements|supabase_vault|pg_graphql|pg_net|pg_cron|pgsodium|plpgsql)$/, reason: 'extensions provided by the platform image; the application requires only pgcrypto, uuid-ossp and unaccent', ref: 'DATABASE.md section 1' },
  { id: 'platform-public-schema-acl', sec: 'schema', key: 'public', reason: 'the public schema ACL is set by the platform (hosted adds supabase_auth_admin usage)', ref: 'DATABASE.md section 2' },
]).map((r) => ({ ...r, optional: true }))

/**
 * Fresh build of the 38 repository migrations (left) against hosted development (right), as observed on 2026-12-11 (DEC-372, DEC-373).
 * Every rule below is an object or difference that hosted development has and the production build must NOT inherit, or a
 * difference in text only.
 */
export const FRESH_CHAIN_VS_HOSTED_DEVELOPMENT = [
  ...PLATFORM_RULES,
  { id: 'archived-mig037-calendar-subscriptions', sec: ['relation', 'column', 'constraint', 'index', 'function'], key: /^(private\.calendar_subscriptions(\.|$)|public\.(manage_calendar_subscription|calendar_subscription_events)\()/, kind: 'only-right',
    reason: 'MIG-037 (archived for V2.1) was applied by hand to development; the production build contains none of it (P9-18a)', ref: 'DEC-225, DEC-372 (3d)' },
  { id: 'v1-import-backup-schema', sec: ['schema', 'relation', 'column', 'constraint', 'index'], key: /^_v1_import_backup(\.|$)/, kind: 'only-right',
    reason: 'DATA-IMPORT-002 operational archive (12 tables) retained in development, excluded from fresh production', ref: 'DATABASE.md section 1, DEC-372 (3c)' },
  { id: 'platform-rls-auto-enable', sec: 'function', key: 'public.rls_auto_enable()', kind: 'only-right', reason: 'Supabase platform function behind the ensure_rls event trigger', ref: 'DEC-370' },
  { id: 'comment-only-function-drift', sec: 'function', key: ['private.guard_registration_insert()', 'public.auto_follow_new_artist()'], kind: 'changed', when: commentOnly,
    reason: 'the hosted bodies were applied before two comment-only edits; code is identical once comments and whitespace are removed', ref: 'DATABASE.md section 3, DEC-307' },
]

/** Clean install against an upgrade of the accepted checkpoint, on the same platform. No intentional differences are expected. */
export const FRESH_VS_UPGRADE = [...PLATFORM_RULES]

export const POLICIES = {
  'fresh-chain-vs-hosted-development': FRESH_CHAIN_VS_HOSTED_DEVELOPMENT,
  'fresh-vs-upgrade': FRESH_VS_UPGRADE,
  'platform-only': PLATFORM_RULES,
  strict: [],
}
