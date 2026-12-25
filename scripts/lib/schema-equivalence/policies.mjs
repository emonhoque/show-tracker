// Comparison policies: which differences between two catalogs are intentional, and why. A difference that no rule covers fails the
// comparison (compare.mjs), and a rule that covers nothing is reported as unused, so this file cannot silently grow stale.
//
// Every rule carries a reason and the record that decided it. Nothing here is a blanket "ignore the section".

import { PLATFORM_EXTENSIONS, PLATFORM_GRANTEES, EXPOSED_GRANTEES, isPlatformEventTrigger, aclList, aclGrantee, fieldValue, withoutFields } from './platform.mjs'

/** True when the payloads of both sides of a changed row are identical once the named leading fields are removed. */
const sameExcept = (d, names) => d.kind === 'changed' && withoutFields(d.left, names) === withoutFields(d.right, names)

/**
 * An explicitly approved difference in one function body, and nothing else. The rule names the function and PINS the exact body hash
 * of both sides (the hash is exact apart from CRLF, see catalog-equivalence.sql). Every other attribute (owner, language, security
 * definer, config, ACL, comment) must be identical, so an approved body difference cannot hide a privilege or security change. A body
 * that is edited again, on either side, no longer matches the pin and is reported; the pin is then reviewed, not widened.
 */
const approvedBodyDifference = ({ id, key, leftMd5, rightMd5, reason, ref }) => ({
  id, sec: 'function', key, kind: 'changed', reason, ref,
  when: (d) => sameExcept(d, ['def_md5', 'lf', 'crlf']) && fieldValue(d.left, 'def_md5') === leftMd5 && fieldValue(d.right, 'def_md5') === rightMd5,
})

/**
 * A function whose only difference is the line endings of its stored body: identical hash (which already ignores CRLF), identical
 * everything else, and one side entirely LF while the other has a CRLF at every line feed. A partial conversion is not covered.
 */
const wholeFileLineEndingConversion = (d) => {
  if (!sameExcept(d, ['crlf'])) return false
  const lf = Number(fieldValue(d.left, 'lf')), l = Number(fieldValue(d.left, 'crlf')), r = Number(fieldValue(d.right, 'crlf'))
  return Number.isFinite(lf) && lf > 0 && ((l === 0 && r === lf) || (r === 0 && l === lf))
}

/** The public schema row differs only by grants to roles that exist solely inside the platform. */
const platformGranteesOnly = (d) => {
  if (d.kind !== 'changed' || fieldValue(d.left, 'owner') !== fieldValue(d.right, 'owner')) return false
  const strip = (payload) => { const acl = aclList(payload); return Array.isArray(acl) ? acl.filter((i) => !PLATFORM_GRANTEES.has(aclGrantee(i))).join(',') : String(acl) }
  const tail = (payload) => payload.slice(payload.indexOf('|cmt='))
  return strip(d.left) === strip(d.right) && tail(d.left) === tail(d.right)
}

/** True when the platform function row is not executable by PUBLIC, anon or authenticated (an exposed one is never excused). */
const notExposed = (payload) => { const acl = aclList(payload); return Array.isArray(acl) && !acl.some((i) => EXPOSED_GRANTEES.has(aclGrantee(i))) }

/**
 * Differences between ANY two Postgres hosts of the same major version (a local Supabase stack, a hosted project, a scratch database
 * in the same cluster). They concern platform state that the repository does not own. Each rule names platform objects exactly (see
 * platform.mjs) and is narrowed by a predicate; none covers a whole section where an application object could also appear.
 */
export const PLATFORM_RULES = ([
  { id: 'platform-default-privileges', sec: 'defacl', reason: 'default privileges are platform and environment state; every application object carries an explicit ACL that is compared (DEC-081)', ref: 'DATABASE.md section 2' },
  { id: 'platform-event-triggers', sec: 'eventtrigger', when: (d) => [d.left, d.right].filter((p) => p !== undefined).every((p) => isPlatformEventTrigger(d.key, p)),
    reason: 'the seven event triggers installed by the platform (PostgREST, graphql, extension access, automatic RLS), by exact name, function and owner; any other event trigger is reported', ref: 'DATABASE.md section 3' },
  { id: 'platform-database-settings', sec: 'dbsetting', reason: 'role and database settings are platform state (timeouts, search paths); the importer target identity is a deliberate local setting', ref: 'DATABASE.md section 5.4' },
  { id: 'platform-publication', sec: 'publication', key: 'supabase_realtime', reason: 'the realtime publication object is created by the platform; the application tables it publishes are compared as pubtable rows and there are none', ref: 'DATABASE.md section 1' },
  { id: 'platform-extensions', sec: 'extension', key: [...PLATFORM_EXTENSIONS], reason: 'extensions provided by the platform image; the application requires only pgcrypto, uuid-ossp and unaccent; any other extension is reported', ref: 'DATABASE.md section 1' },
  { id: 'platform-public-schema-acl', sec: 'schema', key: 'public', kind: 'changed', when: platformGranteesOnly, reason: 'the public schema ACL differs only by grants to platform-internal roles (hosted adds supabase_auth_admin usage); a grant to PUBLIC, anon, authenticated or an application role is reported', ref: 'DATABASE.md section 2' },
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
  { id: 'platform-rls-auto-enable', sec: 'function', key: 'public.rls_auto_enable()', kind: 'only-right', when: (d) => notExposed(d.right), reason: 'Supabase platform function behind the ensure_rls event trigger, while it is executable by no application-facing role (DEC-370); an exposed one is reported', ref: 'DEC-370' },
  { id: 'hosted-function-line-endings', sec: 'function', kind: 'changed', when: wholeFileLineEndingConversion, optional: true,
    reason: 'development bodies were applied from a Windows working copy (CRLF) and the production build comes from LF files; the body hash, which ignores CRLF only, and every other attribute are identical, and the conversion is complete', ref: 'DATABASE.md section 3' },
  approvedBodyDifference({ id: 'approved-body-drift-guard-registration-insert', key: 'private.guard_registration_insert()', leftMd5: 'd273f5e483bdbe3d7cac079ce8999cfa', rightMd5: 'c0a4ec89700c840dab51e2509c49f168',
    reason: 'the hosted body predates a comment-only edit; both exact body hashes are pinned and nothing else about the function differs', ref: 'DATABASE.md section 3, DEC-307' }),
  approvedBodyDifference({ id: 'approved-body-drift-auto-follow-new-artist', key: 'public.auto_follow_new_artist()', leftMd5: '20c52ea5d3507758e67a63ae9e89a423', rightMd5: '1a75358436a845513a6e1834b2cd3aca',
    reason: 'the hosted body predates a comment-only edit; both exact body hashes are pinned and nothing else about the function differs', ref: 'DATABASE.md section 3, DEC-307' }),
]

/**
 * Check constraints that the 41-migration chain added NOT VALID, because development already held V1 artist rows when they were added (MIG-029). The consolidated baseline installs an empty database, so it creates them validated. Enforcement is identical: a
 * NOT VALID constraint is checked for every row inserted or updated afterwards (an import included); only the legacy rows it skipped differ.
 */
const NOT_VALID_IN_CHAIN = ['public.artists.artists_name_length', 'public.artists.artists_spotify_id_format', 'public.artists.artists_spotify_url_format', 'public.artists.artists_image_url_trusted']

/** The row of the chain side differs from the row of the baseline side by "NOT VALID" and validated=false, and by nothing else. */
const validatedOnEmptyInstall = (chainSide) => (d) => {
  if (d.kind !== 'changed') return false
  const chain = chainSide === 'left' ? d.left : d.right, baseline = chainSide === 'left' ? d.right : d.left
  return chain.includes(' NOT VALID|validated=false|') && chain.replace(' NOT VALID|validated=false|', '|validated=true|') === baseline
}
const validatedConstraintsRule = (chainSide) => ({
  id: 'baseline-r1-validated-constraints', sec: 'constraint', key: NOT_VALID_IN_CHAIN, kind: 'changed', when: validatedOnEmptyInstall(chainSide),
  reason: 'the chain added these four checks NOT VALID (development held V1 rows); the baseline creates them validated on an empty database; every later insert and update is checked either way',
  ref: 'DEC-379 (BD-1 revised), MIG-029',
})

/**
 * The accepted 41-migration chain (left) against a fresh build of baseline revision r1 (right), on the same platform. The only
 * intentional differences are the four constraints above; every function body, privilege, policy, trigger and index is identical.
 */
export const CHAIN_001_VS_BASELINE_R1 = [...PLATFORM_RULES, validatedConstraintsRule('left')]

/**
 * A fresh build of baseline revision r1 (left) against hosted development, which was built from the chain (right): the differences of
 * FRESH_CHAIN_VS_HOSTED_DEVELOPMENT plus the four validated constraints.
 */
export const BASELINE_R1_VS_HOSTED_DEVELOPMENT = [...FRESH_CHAIN_VS_HOSTED_DEVELOPMENT, validatedConstraintsRule('right')]

/**
 * Revision r1 with the 55 incremental migrations folded into r2 (left: what production and hosted development hold) against a fresh build of
 * revision r2 (right), on the same platform. No difference of any kind is allowed, so the list is empty; a rule may only be added with a decision.
 */
export const BASELINE_R1_FOLDED_VS_BASELINE_R2 = []

/** Clean install against an upgrade of the accepted checkpoint, on the same platform. No intentional differences are expected. */
export const FRESH_VS_UPGRADE = [...PLATFORM_RULES]

export const POLICIES = {
  'fresh-chain-vs-hosted-development': FRESH_CHAIN_VS_HOSTED_DEVELOPMENT,
  'fresh-vs-upgrade': FRESH_VS_UPGRADE,
  'chain-001-vs-baseline-r1': CHAIN_001_VS_BASELINE_R1,
  'baseline-r1-vs-hosted-development': BASELINE_R1_VS_HOSTED_DEVELOPMENT,
  'baseline-r1-folded-vs-baseline-r2': BASELINE_R1_FOLDED_VS_BASELINE_R2,
  'platform-only': PLATFORM_RULES,
  strict: [],
}
