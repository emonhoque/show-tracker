// Target verification and schema preflight. Read-only: this module only runs SELECTs.
import { LOAD_COLUMNS, TRIGGER_ASSIGNED, TRIGGER_DISABLE, TRIGGER_KEEP } from './load-script.mjs'
import { TARGET_LOAD_ORDER } from './transform.mjs'
import { createHash } from 'node:crypto'

export const TARGET_ID_SETTING = 'show_tracker.import_target'
const GUARDED_EMPTY = [...TARGET_LOAD_ORDER, 'user_badges', 'legacy_identities']
const ENUMS = ['cost_category', 'merch_category', 'merch_condition', 'purchase_source']
const lit = (s) => `'${String(s).replace(/'/g, "''")}'`

/**
 * @returns {Promise<{ ok: boolean, errors: object[], warnings: object[], info: object }>}
 */
export async function preflightTarget(executor, { expectTargetId, sourceEnums, requireEmpty = true, readOnly = false } = {}) {
  const errors = [], warnings = [], info = {}
  const err = (rule, detail = {}) => errors.push({ rule, ...detail })

  // 1. Server and identity.
  const [{ v }] = await executor.query(`select current_setting('server_version_num')::int as v`)
  info.serverVersionNum = v
  const major = Math.floor(v / 10000)
  const accepted = executor.acceptedMajors ?? [17]
  if (!accepted.includes(major)) err('server_major_not_17', { found: major })
  else if (major !== 17) warnings.push({ rule: 'server_major_not_17_test_engine', found: major })
  if (executor.kind === 'docker') {
    const [{ t }] = await executor.query(`select current_setting(${lit(TARGET_ID_SETTING)}, true) as t`)
    if (!expectTargetId) err('target_id_not_given', { hint: 'pass --expect-target-id; the database must carry the matching show_tracker.import_target setting' })
    else if (t !== expectTargetId) err('target_id_mismatch', { found: t ? 'a different id' : 'none set' })
    // The session really is a local, writable PostgreSQL primary of the expected database.
    const [id] = await executor.query(`select current_database() as db, pg_is_in_recovery() as standby, coalesce(host(inet_server_addr()), 'socket') as addr, current_setting('transaction_read_only') as ro`)
    if (id.db !== 'postgres') err('target_database_unexpected')
    if (id.standby) err('target_is_a_standby')
    if (!['socket', '127.0.0.1', '::1'].includes(id.addr)) err('target_address_not_local')
    if (id.ro === 'on' && !readOnly) err('target_session_read_only')
  } else if (executor.kind === 'remote') {
    // A remote target's identity is proved by the production authorization (project, identity marker, migration history, schema digest;
    // production-authorization.mjs), not by the local GUC. The session still has to be a writable primary.
    const [id] = await executor.query(`select pg_is_in_recovery() as standby, current_setting('transaction_read_only') as ro`)
    if (id.standby) err('target_is_a_standby')
    if (id.ro === 'on' && !readOnly) err('target_session_read_only')
  }
  info.executor = executor.kind

  // 2. Required objects.
  const fns = await executor.query(`select n.nspname||'.'||p.proname as f from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where (n.nspname, p.proname) in (('private','audit_begin_import'),('private','sync_billing_entry_ids'),('private','seed_legacy_identities'))`)
  for (const f of ['private.audit_begin_import', 'private.sync_billing_entry_ids', 'private.seed_legacy_identities']) {
    if (!fns.some((x) => x.f === f)) err('required_function_missing', { function: f })
  }

  // 3. The Discord RSVP sync must already be retired in the schema (MIG-054). A marker comment alone proves nothing, so the
  //    function bodies are also read with their comments removed: they must be exact no-ops. Their triggers are
  //    disabled for the load, and checks V-02 and V-04 show that no RSVP changed.
  const sync = await executor.query(`select proname, prosrc from pg_proc where pronamespace = 'public'::regnamespace and proname in ('sync_discord_rsvp_to_main','remove_discord_rsvp_from_main')`)
  if (sync.length !== 2) err('rsvp_sync_functions_missing')
  for (const f of sync) {
    const code = f.prosrc.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/--[^\n]*/g, ' ').toLowerCase()
    if (!f.prosrc.includes('Retired (DEC-352, MIG-054)')) err('rsvp_sync_function_not_retired', { function: f.proname })
    // Comments removed, the body must be exactly a no-op that returns the row untouched.
    if (!/^\s*begin\s+return\s+(new|old)\s*;\s*end\s*;?\s*$/.test(code)) err('rsvp_sync_function_not_a_noop', { function: f.proname })
  }

  // 4. Columns: everything the importer writes exists; nothing NOT NULL without a default is left unwritten.
  const cols = await executor.query(`select c.relname as t, a.attname as c, a.attnotnull as nn, a.atthasdef as hasdef, a.attgenerated <> '' as gen
    from pg_attribute a join pg_class c on c.oid = a.attrelid where c.relnamespace = 'public'::regnamespace and c.relkind = 'r' and a.attnum > 0 and not a.attisdropped
      and c.relname in (${GUARDED_EMPTY.map(lit).join(',')})`)
  const byTable = new Map()
  for (const c of cols) { const m = byTable.get(c.t) ?? new Map(); m.set(c.c, c); byTable.set(c.t, m) }
  for (const table of TARGET_LOAD_ORDER) {
    const have = byTable.get(table)
    if (!have) { err('target_table_missing', { table }); continue }
    for (const c of LOAD_COLUMNS[table]) if (!have.has(c)) err('target_column_missing', { table, column: c })
    for (const [name, c] of have) {
      if (c.nn && !c.hasdef && !c.gen && !LOAD_COLUMNS[table].includes(name) && !(TRIGGER_ASSIGNED[table] ?? []).includes(name)) {
        err('target_column_not_loaded', { table, column: name, hint: 'a NOT NULL column without a default was added; extend the importer' })
      }
    }
  }
  for (const t of ['user_badges', 'legacy_identities']) if (!byTable.get(t)) err('target_table_missing', { table: t })

  // 5. Triggers on the tables the import touches: each must be classified.
  const trig = await executor.query(`select c.relname as t, g.tgname as n, g.tgenabled as e from pg_trigger g join pg_class c on c.oid = g.tgrelid
    where not g.tgisinternal and c.relnamespace = 'public'::regnamespace and c.relname in (${GUARDED_EMPTY.map(lit).join(',')})`)
  const known = new Set([...TRIGGER_KEEP.map(([t, n]) => `${t}.${n}`), ...TRIGGER_DISABLE.map((d) => `${d.table}.${d.name}`)])
  for (const g of trig) {
    if (!known.has(`${g.t}.${g.n}`)) err('trigger_not_classified', { table: g.t, trigger: g.n, hint: 'review what it does, then add it to TRIGGER_KEEP or TRIGGER_DISABLE' })
    if (g.e !== 'O') err('trigger_not_in_default_state', { table: g.t, trigger: g.n, state: g.e })
  }
  for (const d of TRIGGER_DISABLE) if (!trig.some((g) => g.t === d.table && g.n === d.name)) warnings.push({ rule: 'trigger_to_disable_absent', table: d.table, trigger: d.name })

  // 6. Enum values the source uses exist in the target.
  const enums = await executor.query(`select t.typname as n, array_agg(e.enumlabel order by e.enumsortorder) as v from pg_type t join pg_enum e on e.enumtypid = t.oid
    where t.typnamespace = 'public'::regnamespace and t.typname in (${ENUMS.map(lit).join(',')}) group by 1`)
  for (const [name, values] of Object.entries(sourceEnums ?? {})) {
    const have = enums.find((e) => e.n === name)?.v ?? []
    for (const x of values) if (!have.includes(x)) err('target_enum_value_missing', { enum: name })
  }

  // 7. Rerun refusal: the tables the import fills must be empty (DATABASE 5.4 item 6), and no earlier import may have left state.
  if (requireEmpty) {
    const counts = await executor.query(GUARDED_EMPTY.map((t) => `select ${lit(t)} as t, count(*)::int as n from public.${t}`).join(' union all '))
    info.nonEmpty = counts.filter((c) => c.n > 0).map((c) => c.t)
    for (const c of counts) if (c.n > 0) err('target_not_empty', { table: c.t, rows: c.n, hint: 'the importer refuses a re-run; start from a clean target' })
    const priv = await executor.query(`select (select count(*)::int from pg_class where relnamespace = 'private'::regnamespace and relname in ('badge_archive', 'legacy_reconciliations')) as tables`)
    if (priv[0].tables === 2) {
      const left = await executor.query(`select (select count(*)::int from private.badge_archive) as archived, (select count(*)::int from private.legacy_reconciliations) as reconciled`)
      if (left[0].archived || left[0].reconciled) err('target_private_state_not_empty', { archived: left[0].archived, reconciled: left[0].reconciled })
    }
    const earlier = await executor.query(`select count(*)::int as n from private.audit_events where actor_kind = 'migration' and summary ->> 'label' like 'v1-import %'`)
    if (earlier[0].n) err('target_has_an_earlier_import_event', { events: earlier[0].n })
    const open = await executor.query(`select count(*)::int as n from public.invitation_legacy_identities`)
    info.invitationMappingsBefore = open[0].n
  }

  // 8. A fingerprint of the public and private catalog (tables, columns, types) for the evidence record.
  const catalog = await executor.query(`select c.relnamespace::regnamespace::text||'.'||c.relname||'.'||a.attname||':'||format_type(a.atttypid, a.atttypmod) as k
    from pg_attribute a join pg_class c on c.oid = a.attrelid where c.relnamespace in ('public'::regnamespace, 'private'::regnamespace) and c.relkind = 'r' and a.attnum > 0 and not a.attisdropped`)
  info.schemaFingerprint = createHash('sha256').update(catalog.map((r) => r.k).sort().join('\n')).digest('hex')
  info.tables = new Set(catalog.map((r) => r.k.split('.').slice(0, 2).join('.'))).size
  const mig055 = await executor.query(`select count(*)::int as n from pg_class where relnamespace = 'private'::regnamespace and relname in ('legacy_reconciliations','badge_archive')`)
  info.mig055Present = mig055[0].n === 2
  return { ok: errors.length === 0, errors, warnings, info }
}
