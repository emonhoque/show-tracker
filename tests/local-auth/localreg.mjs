// Real-Auth verification of the registration policy against a THROWAWAY LOCAL Supabase stack built from
// supabase/migrations (the real GoTrue, PostgREST and Postgres, with a local inbox). Synthetic credentials only:
// every address uses example.test and every password is generated per run. Keys are read from `supabase status` at
// run time and never printed or written. Refuses to run against anything but 127.0.0.1:54421. It says nothing about
// the hosted V2 project, and Google and Discord cannot run on a local stack.
//
// Usage: npm run test:auth            starts the stack, runs the checks, removes the stack (needs Docker + Supabase CLI)
//        npm run test:auth -- --keep  leaves the stack running (stop it: supabase stop --no-backup --workdir .local/auth-stack)
import { spawnSync, spawn } from 'node:child_process'
import crypto from 'node:crypto'
import fs from 'node:fs'
import { fileURLToPath } from 'node:url'

const REPO = fileURLToPath(new URL('../../', import.meta.url)).split('\\').join('/').replace(/\/$/, '')
const DIR = REPO + '/.local/auth-stack' // git-ignored working directory
const API = 'http://127.0.0.1:54421'
const MAIL = 'http://127.0.0.1:54424'
const DB = 'supabase_db_st-local-reg-test'

// --- Throwaway stack ----------------------------------------------------------
// Everything lives under the git-ignored .local/ directory. The project id is fixed (st-local-reg-test) and the
// ports (54420-54429, see config.toml) avoid the CLI defaults, so an existing local Supabase project is untouched.
// CLI output goes to a log, not the terminal: `supabase start` prints the stack's (throwaway) keys.
const KEEP = process.argv.includes('--keep')
fs.mkdirSync(DIR + '/supabase/migrations', { recursive: true })
const cli = (args) => {
  const log = fs.openSync(DIR + `/${args[0]}.log`, 'w')
  const result = spawnSync('supabase', [...args, '--workdir', DIR], { stdio: ['ignore', log, log] })
  if (result.error) throw new Error('Could not run the Supabase CLI: ' + result.error.message)
  return result.status ?? 1
}
const stopStack = () => { if (fs.existsSync(DIR + '/supabase/config.toml')) cli(['stop', '--no-backup']) }
stopStack() // always start from a fresh database built from the repository migrations
fs.rmSync(DIR + '/supabase/migrations', { recursive: true, force: true })
fs.mkdirSync(DIR + '/supabase/migrations', { recursive: true })
fs.copyFileSync(REPO + '/tests/local-auth/config.toml', DIR + '/supabase/config.toml')
for (const f of fs.readdirSync(REPO + '/supabase/migrations').filter((f) => f.endsWith('.sql'))) {
  fs.copyFileSync(REPO + '/supabase/migrations/' + f, DIR + '/supabase/migrations/' + f)
}
if (!KEEP) process.on('exit', stopStack)
console.log('Starting the local stack (the first start pulls Docker images)...')
// Only what the registration tests use: studio, imgproxy, edge-runtime, logflare, vector and postgres-meta are excluded.
if (cli(['start', '-x', 'studio,imgproxy,edge-runtime,logflare,vector,postgres-meta']) !== 0) throw new Error('supabase start failed, see .local/auth-stack/start.log')

const status = spawnSync('supabase', ['status', '-o', 'env', '--workdir', DIR], { encoding: 'utf8' })
const env = Object.fromEntries(status.stdout.split(/\r?\n/).map((l) => l.match(/^([A-Z_]+)="?(.*?)"?$/)).filter(Boolean).map((m) => [m[1], m[2]]))
if (env.API_URL !== API) throw new Error('Target is not the throwaway local stack. Aborting.')
const PUB = env.PUBLISHABLE_KEY, SEC = env.SECRET_KEY
if (!PUB || !SEC) throw new Error('local keys not found')

const results = []
const rec = (id, name, pass, detail = '') => {
  results.push({ id, name, status: pass ? 'PASS' : 'FAIL', detail })
  fs.writeFileSync(DIR + '/lr-results.json', JSON.stringify(results, null, 2))
  console.log(`${pass ? 'PASS' : 'FAIL'}  ${id} ${name}${detail ? ' :: ' + detail : ''}`)
}
const sha = (v) => crypto.createHash('sha256').update(v).digest('hex')
const rand = (n = 5) => crypto.randomBytes(n).toString('hex')
const pause = (ms) => new Promise((r) => setTimeout(r, ms))

function psql(sql, flags = []) {
  const r = spawnSync('docker', ['exec', '-i', DB, 'psql', '-U', 'postgres', '-d', 'postgres', '-At', '-v', 'ON_ERROR_STOP=1', ...flags], { input: sql, encoding: 'utf8' })
  if (r.status !== 0) throw new Error('sql failed: ' + r.stderr.slice(0, 300))
  return r.stdout.trim()
}
const psqlAsync = (sql) => new Promise((resolve, reject) => {
  const c = spawn('docker', ['exec', '-i', DB, 'psql', '-U', 'postgres', '-d', 'postgres', '-At', '-v', 'ON_ERROR_STOP=1'])
  let err = ''; c.stderr.on('data', (d) => { err += d }); c.on('close', (code) => (code ? reject(new Error(err.slice(0, 200))) : resolve())); c.stdin.end(sql)
})
const rows = (q) => JSON.parse(psql(`select coalesce(json_agg(t), '[]'::json) from (${q}) t`))
const one = (q) => rows(q)[0]

// --- ACL guard (default-deny) -------------------------------------------------
// Why here: this stack keeps Supabase's broad local default privileges (API roles get everything on new objects in
// `public`), the worst case, while hosted V2 is narrower. A migration that is correct here is correct everywhere.
// Rules: every non-owner privilege on a table, column, sequence, routine and the private schema must be on ALLOW below
// (so a NEW object with default privileges is flagged, not just known ones), and the hard rules hold whatever ALLOW says.
// A new object that is correctly locked down (nothing granted to anyone but its owner) needs no entry. One that the
// application uses needs an entry here in the same change as its migration, which is the point: the grant is deliberate.
const API_ROLES = ['PUBLIC', 'anon', 'authenticated', 'service_role']
const PRIV = { SELECT: 'r', INSERT: 'a', UPDATE: 'w', DELETE: 'd', TRUNCATE: 'D', REFERENCES: 'x', TRIGGER: 't', MAINTAIN: 'm', USAGE: 'U', EXECUTE: 'X', CREATE: 'C' }
const ACL_SQL = `
with ns as (select oid, nspname from pg_namespace where nspname in ('public', 'private')),
own_rel as (select c.oid, n.nspname || '.' || c.relname as name, c.relkind, c.relowner, c.relacl, c.relrowsecurity, c.reloptions
  from pg_class c join ns n on n.oid = c.relnamespace
  where c.relkind in ('r', 'p', 'v', 'm', 'S', 'f') and not exists (select 1 from pg_depend d where d.objid = c.oid and d.deptype = 'e')),
own_fn as (select p.oid, n.nspname || '.' || p.proname || '(' || oidvectortypes(p.proargtypes) || ')' as name, p.proowner, p.proacl, p.prosecdef, p.proconfig
  from pg_proc p join ns n on n.oid = p.pronamespace
  where p.prokind in ('f', 'p') and not exists (select 1 from pg_depend d where d.objid = p.oid and d.deptype = 'e')),
acl as (
  select 'rel' k, r.name o, case e.grantee when 0 then 'PUBLIC' else pg_get_userbyid(e.grantee) end g, e.privilege_type p, e.is_grantable gr
    from own_rel r, aclexplode(coalesce(r.relacl, acldefault((case when r.relkind = 'S' then 's' else 'r' end)::"char", r.relowner))) e where e.grantee <> r.relowner
  union all
  select 'col', r.name || '.' || a.attname, case e.grantee when 0 then 'PUBLIC' else pg_get_userbyid(e.grantee) end, e.privilege_type, e.is_grantable
    from own_rel r join pg_attribute a on a.attrelid = r.oid and a.attacl is not null and not a.attisdropped, aclexplode(a.attacl) e where e.grantee <> r.relowner
  union all
  select 'fn', f.name, case e.grantee when 0 then 'PUBLIC' else pg_get_userbyid(e.grantee) end, e.privilege_type, e.is_grantable
    from own_fn f, aclexplode(coalesce(f.proacl, acldefault('f', f.proowner))) e where e.grantee <> f.proowner
  union all
  select 'nsp', n.nspname, case e.grantee when 0 then 'PUBLIC' else pg_get_userbyid(e.grantee) end, e.privilege_type, e.is_grantable
    from pg_namespace n, aclexplode(coalesce(n.nspacl, acldefault('n', n.nspowner))) e where n.nspname = 'private' and e.grantee <> n.nspowner)
select json_build_object(
  'acl', (select coalesce(json_agg(json_build_object('k', k, 'o', o, 'g', g, 'p', p, 'gr', gr)), '[]'::json) from acl),
  'rels', (select coalesce(json_agg(json_build_object('name', name, 'kind', relkind::text, 'rls', relrowsecurity, 'opts', coalesce(reloptions, '{}'))), '[]'::json) from own_rel),
  'fns', (select coalesce(json_agg(json_build_object('name', name, 'definer', prosecdef, 'cfg', coalesce(proconfig, '{}'))), '[]'::json) from own_fn))`
/** Reads the ACL state. `setup` SQL runs first inside a transaction that is always rolled back (nothing persists). */
const collectAcl = (setup = '') => JSON.parse(psql(`begin;\n${setup};\n${ACL_SQL};\nrollback;`, ['-q']))

const ALLOW = new Set()
const allow = (k, o, g, privs, into = ALLOW) => into.add(`${k} ${o} ${g} ${[...privs].sort().join('')}`)
const SERVICE_TABLES = ['artists', 'discord_annual_posts', 'discord_artist_follows', 'discord_release_posts', 'discord_rsvps', 'discord_user_mapping', 'merch_item_images', 'merch_items',
  'presale_guild_settings', 'presale_reminder_subscribers', 'presale_reminders', 'releases', 'rsvps', 'secret_badge_definitions', 'show_costs', 'shows', 'user_artists', 'user_badges',
  'profiles', 'app_admins', 'invitations', 'legacy_identities', 'invitation_legacy_identities']
for (const t of SERVICE_TABLES) allow('rel', 'public.' + t, 'service_role', 'arwd') // trusted server operations; the private tables get nothing
for (const [t, p] of Object.entries({ profiles: 'r', artists: 'r', releases: 'r', user_badges: 'r', shows: 'rd', rsvps: 'rd', show_costs: 'rd', merch_items: 'rd', merch_item_images: 'rd', user_artists: 'rd', show_ticket_status: 'rd', show_ticket_private: 'r', show_series: 'rd' })) allow('rel', 'public.' + t, 'authenticated', p)
const MERCH = ['artist_name', 'artist_id', 'show_id', 'name', 'category', 'variant', 'quantity', 'condition', 'purchase_date', 'purchase_price_minor', 'currency', 'purchase_source', 'is_signed', 'is_limited_edition', 'is_custom', 'notes']
const SHOW = ['title', 'date_time', 'venue', 'ticket_url', 'notes', 'time_local', 'city', 'spotify_url', 'apple_music_url', 'google_photos_url', 'poster_url', 'show_artists', 'ticket_provider']
const SERIES = ['name', 'description', 'artwork_url']
// Column grants (authenticated): [insert columns, update columns]
for (const [t, [ins, upd]] of Object.entries({
  profiles: [[], ['display_name', 'avatar_url', 'theme_id', 'appearance_mode']],
  shows: [[...SHOW, 'series_id'], [...SHOW, 'series_id']],
  show_series: [SERIES, SERIES],
  rsvps: [['show_id', 'user_id', 'status', 'updated_at'], ['status', 'updated_at']],
  show_costs: [['show_id', 'user_id', 'category', 'amount_minor', 'currency', 'note'], ['category', 'amount_minor', 'currency', 'note']],
  merch_items: [['user_id', ...MERCH], MERCH],
  merch_item_images: [['merch_item_id', 'image_url', 'display_order'], ['image_url', 'display_order']],
  user_artists: [['user_id', 'artist_id'], []],
  show_ticket_status: [['show_id', 'user_id', 'status'], ['status']],
  show_ticket_private: [['show_id', 'user_id', 'question_state', 'provider_override', 'access_method'], ['question_state', 'provider_override', 'access_method', 'updated_at']],
})) {
  for (const c of new Set([...ins, ...upd])) allow('col', `public.${t}.${c}`, 'authenticated', (ins.includes(c) ? 'a' : '') + (upd.includes(c) ? 'w' : ''))
}
// Routine execution. Intentional exceptions: anon runs only the pre-authentication registration-mode lookup; Auth runs only the hook.
const ROUTINES = {
  anon: ['public.get_registration_mode()'],
  authenticated: ['public.get_registration_mode()', 'private.is_member()', 'private.is_admin()', 'public.claim_my_legacy_identities()', 'private.get_registration_settings()', 'private.set_registration_mode(text, integer)',
    'private.list_registration_members(integer)', 'public.get_registration_settings()', 'public.set_registration_mode(text, integer)', 'public.list_registration_members(integer)', 'public.save_my_ticket(uuid, text, text, text)', 'public.set_my_rsvp(uuid, text)'],
  service_role: ['private.is_member()', 'private.is_admin()', 'public.admin_apply_legacy_claims(uuid)', 'public.admin_seed_legacy_identities()'],
  supabase_auth_admin: ['public.hook_before_user_created(jsonb)'],
}
for (const [role, fns] of Object.entries(ROUTINES)) for (const f of fns) allow('fn', f, role, 'X')
for (const role of ['authenticated', 'service_role']) allow('nsp', 'private', role, 'U') // the private schema is not exposed; no table in it is granted to anyone

function aclFacts(snap) {
  const m = new Map()
  for (const a of snap.acl) {
    const key = `${a.k} ${a.o} ${a.g}`
    const e = m.get(key) ?? { k: a.k, o: a.o, g: a.g, privs: new Set(), grantable: false }
    e.privs.add(PRIV[a.p] ?? a.p); e.grantable ||= a.gr; m.set(key, e)
  }
  return [...m].map(([key, e]) => ({ k: e.k, o: e.o, g: e.g, privs: [...e.privs].sort().join(''), grantable: e.grantable, text: `${key} ${[...e.privs].sort().join('')}` }))
}
/** Every violation, as "[category] detail". Empty means the state is exactly the allowlist and every hard rule holds. */
function aclViolations(snap, allowed = ALLOW) {
  const out = [], v = (cat, msg) => out.push(`[${cat}] ${msg}`), facts = aclFacts(snap)
  const present = new Set(facts.map((f) => f.text))
  for (const f of facts) if (!allowed.has(f.text) || f.grantable) v('unexpected-privilege', f.text + (f.grantable ? ' WITH GRANT OPTION' : ''))
  for (const a of allowed) if (!present.has(a)) v('missing-privilege', a + ' (allowlisted but not granted)')
  for (const f of facts) {
    const { k, o, g } = f
    if (['rel', 'col'].includes(k) && API_ROLES.includes(g) && /[Dxtm]/.test(f.privs)) v('forbidden-privilege', `${f.text}: TRUNCATE, REFERENCES, TRIGGER and MAINTAIN are never granted to API roles`)
    if (k === 'fn' && g === 'PUBLIC') v('public-execute', `${o} is executable by PUBLIC`)
    if (k === 'fn' && g === 'anon' && !ROUTINES.anon.includes(o)) v('anon-execute', `${o} is executable by anon`)
    if (['rel', 'col'].includes(k) && g === 'anon') v('anon-relation-access', f.text)
    if (['rel', 'col'].includes(k) && g === 'PUBLIC') v('public-relation-access', f.text)
    if ((g === 'PUBLIC' || g === 'anon') && (o.startsWith('private.') || k === 'nsp')) v('private-access', f.text)
  }
  for (const r of snap.rels) {
    if (['r', 'p'].includes(r.kind) && !r.rls) v('rls-disabled', `${r.name} has row level security off`)
    if (r.kind === 'v' && !r.opts.some((o) => /^security_invoker=(true|on)$/.test(o))) v('view-not-invoker', `${r.name} is a view without security_invoker`)
    if (r.kind === 'm' && r.name.startsWith('public.')) v('materialized-view', `${r.name}: no materialized views in API-reachable schemas without approval`)
  }
  for (const f of snap.fns) if (f.definer && !f.cfg.some((c) => c.startsWith('search_path='))) v('definer-search-path', `${f.name} is SECURITY DEFINER without a fixed search_path`)
  return out
}

async function http(base, path, { method = 'GET', body, token, key = PUB, headers = {} } = {}) {
  const r = await fetch(base + path, {
    method, redirect: 'manual',
    headers: { apikey: key, ...(token ? { Authorization: 'Bearer ' + token } : {}), ...(body ? { 'Content-Type': 'application/json' } : {}), ...headers },
    body: body ? JSON.stringify(body) : undefined,
  })
  const text = await r.text()
  let json = null
  try { json = text ? JSON.parse(text) : null } catch { /* not json */ }
  return { status: r.status, json, text, headers: r.headers }
}
const auth = (path, opts) => http(API, '/auth/v1' + path, opts)
const rest = (path, opts) => http(API, '/rest/v1' + path, opts)
const rpc = (fn, body, token) => rest('/rpc/' + fn, { method: 'POST', body: body ?? {}, token })

const message = (r) => (r.json?.msg || r.json?.message || r.json?.error_description || r.json?.error || r.text || '').toString()
const userCount = () => one('select count(*)::int c from auth.users').c
const userByEmail = (email) => one(`select u.id, u.email, u.email_confirmed_at, u.raw_user_meta_data, (select count(*)::int from public.profiles p where p.id = u.id) profiles from auth.users u where u.email = '${email.toLowerCase()}'`)
const invitation = (email) => one(`select id, used_at, used_by, revoked_at from public.invitations where email = '${email.toLowerCase()}' order by created_at desc limit 1`)
const mode = () => one('select mode, revision from private.registration_policy')

function addInvitation(email, token, { expired = false, revoked = false } = {}) {
  const created = expired ? "now() - interval '3 days'" : 'now()'
  const expires = expired ? "now() - interval '1 day'" : "now() + interval '7 days'"
  const id = psql(`insert into public.invitations (email, token_hash, created_at, expires_at, revoked_at) values ('${email.toLowerCase()}', '${sha(token)}', ${created}, ${expires}, ${revoked ? 'now()' : 'null'}) returning id`).split('\n')[0]
  return id
}
const signup = (email, password, token) => auth('/signup', { method: 'POST', body: { email, password, ...(token ? { data: { invite_token: token } } : {}) } })

async function clearMail() { await http(MAIL, '/api/v1/messages', { method: 'DELETE', key: '' }) }
async function mailLink(email, wait = 10000) {
  const until = Date.now() + wait
  while (Date.now() < until) {
    const list = await http(MAIL, '/api/v1/search?query=' + encodeURIComponent('to:' + email.toLowerCase()), { key: '' })
    const first = list.json?.messages?.[0]
    if (first) {
      const msg = await http(MAIL, '/api/v1/message/' + first.ID, { key: '' })
      const body = (msg.json?.HTML || '') + ' ' + (msg.json?.Text || '')
      const m = body.match(/https?:\/\/[^\s"'<>]*\/auth\/v1\/verify[^\s"'<>]*/)
      return { subject: msg.json?.Subject, link: m ? m[0].replace(/&amp;/g, '&') : null, count: list.json.messages.length }
    }
    await pause(300)
  }
  return null
}
async function follow(link) {
  const r = await fetch(link, { redirect: 'manual' })
  const loc = r.headers.get('location') || ''
  const frag = new URLSearchParams(loc.split('#')[1] || loc.split('?')[1] || '')
  return { status: r.status, access_token: frag.get('access_token'), error: frag.get('error_code') || frag.get('error'), location: loc.length }
}
async function signIn(email, password) {
  const r = await auth('/token?grant_type=password', { method: 'POST', body: { email, password } })
  return { ...r, token: r.json?.access_token, id: r.json?.user?.id }
}
const password = () => 'Fixture-' + rand(8) + '-Aa1!'

/** Full ordinary provisioning in the current mode: signup, mail, verify, sign in. */
async function provision(email, { token, pass = password() } = {}) {
  await clearMail()
  const s = await signup(email, pass, token)
  if (s.status >= 400) return { signup: s }
  const mail = await mailLink(email)
  const verified = mail?.link ? await follow(mail.link) : null
  const si = await signIn(email, pass)
  return { signup: s, mail, verified, signIn: si, pass }
}

async function setMode(token, newMode, revision) {
  return rpc('set_registration_mode', { p_mode: newMode, p_expected_revision: revision }, token)
}

// ---------------------------------------------------------------- reset
psql(`delete from public.invitation_legacy_identities; delete from public.legacy_identities; delete from public.invitations; delete from public.app_admins; delete from auth.users;
  delete from private.registration_policy_audit; update private.registration_policy set mode = 'invite_only', revision = 0;`)
await clearMail()
const repoMigrations = fs.readdirSync(REPO + '/supabase/migrations').filter((f) => f.endsWith('.sql')).length
const applied = one('select count(*)::int c from supabase_migrations.schema_migrations').c
rec('LR-00', 'throwaway stack is isolated and clean: local project only, hook bound, policy Invite only revision 0, and its database was built from the repository migrations',
  userCount() === 0 && mode().mode === 'invite_only' && rows(`select 1 from pg_proc where proname = 'hook_before_user_created'`).length === 1 && applied === repoMigrations, `api 127.0.0.1:54421, ${applied} of ${repoMigrations} migrations`)
const avatarConstraints = rows(`select conname, convalidated from pg_constraint where conrelid = 'public.profiles'::regclass and conname like 'profiles_avatar_url%'`)
rec('LR-00b', 'the fresh database has the trusted-avatar constraint (the only avatar constraint, validated) and a setter that raises PT409',
  avatarConstraints.length === 1 && avatarConstraints[0].conname === 'profiles_avatar_url_trusted' && avatarConstraints[0].convalidated === true &&
  psql(`select pg_get_functiondef('private.set_registration_mode'::regproc) like '%PT409%'`) === 't')

// ---------------------------------------------------------------- ACL guard (see the definitions above)
// Every probe below runs inside a transaction that is rolled back, so nothing it creates survives.
const viol = (setup = '', allowed = ALLOW) => aclViolations(collectAcl(setup), allowed)
const hit = (list, cat, needle = '') => list.some((x) => x.startsWith(`[${cat}]`) && x.includes(needle))
const aclBase = collectAcl()
const aclBaseViolations = aclViolations(aclBase)
rec('LR-50', 'ACL guard: every privilege on every table, column, sequence, routine and the private schema of the fresh database is on the allowlist, and every hard rule holds (RLS on, views invoker-only, no materialized views, no TRUNCATE/REFERENCES/TRIGGER/MAINTAIN, no PUBLIC routine execution, fixed search_path on SECURITY DEFINER)',
  aclBaseViolations.length === 0, aclBaseViolations.length ? aclBaseViolations.slice(0, 3).join(' | ') : `${aclFacts(aclBase).length} privilege entries over ${aclBase.rels.length} relations and ${aclBase.fns.length} routines`)
const aclFactsBase = aclFacts(aclBase)
rec('LR-50b', 'ACL guard keeps the intentional exceptions: anon runs only the pre-authentication registration-mode lookup, Auth runs only the hook, and the private tables are granted to no role',
  JSON.stringify(aclFactsBase.filter((f) => f.g === 'anon').map((f) => f.text)) === JSON.stringify(['fn public.get_registration_mode() anon X']) &&
  JSON.stringify(aclFactsBase.filter((f) => f.g === 'supabase_auth_admin').map((f) => f.text)) === JSON.stringify(['fn public.hook_before_user_created(jsonb) supabase_auth_admin X']) &&
  !aclFactsBase.some((f) => f.k === 'rel' && f.o.startsWith('private.')) && aclBase.rels.filter((r) => r.name.startsWith('private.')).length === 2)

// The negative tests are only worst-case probes while this stack keeps the broad local defaults; say so, and adapt if it ever stops.
const broadDefaults = psql(`select exists (select 1 from pg_default_acl d, aclexplode(d.defaclacl) e where d.defaclrole = 'postgres'::regrole and d.defaclnamespace = 'public'::regnamespace and d.defaclobjtype = 'r' and e.grantee = 'anon'::regrole and e.privilege_type = 'SELECT')`) === 't'
console.log(`      (local default privileges for new public objects: ${broadDefaults ? 'broad, the worst case' : 'narrow; default-dependent probes are skipped'})`)

// A new table, with nothing revoked (a migration that forgot the privilege step).
const newTable = 'create table public.zz_guard_t (id uuid primary key default gen_random_uuid(), v text)'
const vTable = viol(newTable)
rec('LR-51', 'ACL guard, negative: a new table with default privileges and no RLS is detected (unlisted privileges, forbidden TRUNCATE/REFERENCES/TRIGGER/MAINTAIN, RLS off)',
  hit(vTable, 'unexpected-privilege', 'public.zz_guard_t') && hit(vTable, 'forbidden-privilege', 'public.zz_guard_t') && hit(vTable, 'rls-disabled', 'public.zz_guard_t') &&
  (!broadDefaults || (hit(vTable, 'unexpected-privilege', 'zz_guard_t anon') && hit(vTable, 'unexpected-privilege', 'zz_guard_t service_role'))), `${vTable.length} violations`)

// New routines: untouched, and the incomplete rule "revoke from public" only.
const vFn = viol(`create function public.zz_guard_f() returns int language sql as 'select 1';
  create function public.zz_guard_g() returns int language sql as 'select 1'; revoke execute on function public.zz_guard_g() from public;`)
rec('LR-52', 'ACL guard, negative: a new routine is executable by PUBLIC (detected), and revoking from PUBLIC alone is not enough while API roles keep their default grants (detected)',
  hit(vFn, 'public-execute', 'zz_guard_f') && !hit(vFn, 'public-execute', 'zz_guard_g') && (!broadDefaults || (hit(vFn, 'anon-execute', 'zz_guard_g') && hit(vFn, 'unexpected-privilege', 'zz_guard_g() authenticated'))))

// Sequences, views, materialized views, SECURITY DEFINER.
const vObj = viol(`create sequence public.zz_guard_s; create view public.zz_guard_v as select 1 as x; create materialized view public.zz_guard_m as select 1 as x;
  create function public.zz_guard_d() returns int language sql security definer as 'select 1';
  revoke all on function public.zz_guard_d() from public, anon, authenticated, service_role`)
rec('LR-53', 'ACL guard, negative: a view without security_invoker, a materialized view in public and a SECURITY DEFINER routine without a fixed search_path are detected, and so are sequence privileges that were never revoked',
  hit(vObj, 'view-not-invoker', 'zz_guard_v') && hit(vObj, 'materialized-view', 'zz_guard_m') && hit(vObj, 'definer-search-path', 'zz_guard_d') &&
  !hit(vObj, 'unexpected-privilege', 'zz_guard_d') && (!broadDefaults || hit(vObj, 'unexpected-privilege', 'rel public.zz_guard_s')))

// Registering the new table's intent on the allowlist does not hide the defaults it was left with; a correct migration passes.
const registered = new Set(ALLOW); allow('rel', 'public.zz_guard_t', 'authenticated', 'r', registered)
const vReg = viol(newTable, registered)
const correct = `create table public.zz_ok (id uuid primary key default gen_random_uuid(), v text);
  alter table public.zz_ok enable row level security;
  revoke all on table public.zz_ok from public, anon, authenticated, service_role;
  grant select on public.zz_ok to authenticated;
  create view public.zz_ok_v with (security_invoker = true) as select id from public.zz_ok;
  revoke all on table public.zz_ok_v from public, anon, authenticated, service_role;
  grant select on public.zz_ok_v to authenticated;
  create function public.zz_ok_f() returns int language sql security invoker set search_path = '' as 'select 1';
  revoke all on function public.zz_ok_f() from public, anon, authenticated, service_role;
  grant execute on function public.zz_ok_f() to authenticated`
const okAllow = new Set(ALLOW)
allow('rel', 'public.zz_ok', 'authenticated', 'r', okAllow); allow('rel', 'public.zz_ok_v', 'authenticated', 'r', okAllow); allow('fn', 'public.zz_ok_f()', 'authenticated', 'X', okAllow)
const okSnap = collectAcl(correct)
const vOkRegistered = aclViolations(okSnap, okAllow), vOkUnregistered = aclViolations(okSnap)
rec('LR-54a', 'ACL guard, negative: registering a new table on the allowlist does not hide default privileges it was left with (TRUNCATE etc., other roles, RLS off still detected)',
  hit(vReg, 'forbidden-privilege', 'zz_guard_t') && hit(vReg, 'rls-disabled', 'zz_guard_t') && hit(vReg, 'unexpected-privilege', 'zz_guard_t service_role'))
rec('LR-54b', 'ACL guard, positive control: a correctly written migration (RLS, revoke from PUBLIC and all API roles, minimal grants, invoker view, fixed search_path) passes once registered, and is flagged as unlisted until it is',
  vOkRegistered.length === 0 && vOkUnregistered.length === 3 && vOkUnregistered.every((x) => x.startsWith('[unexpected-privilege]') && x.includes('authenticated')), `${vOkRegistered.length} violations registered, ${vOkUnregistered.length} unregistered`)

// Tampering with the existing, correct objects: each statement must be caught under its own category.
const tamper = [
  ['grant truncate on public.shows to authenticated', 'forbidden-privilege'],
  ['grant update (user_id) on public.rsvps to authenticated', 'unexpected-privilege'],
  ['grant select on public.app_admins to anon', 'anon-relation-access'],
  ['grant select on public.profiles to authenticated with grant option', 'unexpected-privilege'],
  ['grant select on private.registration_policy to authenticated', 'unexpected-privilege'],
  ['grant usage on schema private to anon', 'private-access'],
  ['grant execute on function public.admin_seed_legacy_identities() to authenticated', 'unexpected-privilege'],
  ['grant execute on function public.admin_seed_legacy_identities() to anon', 'anon-execute'],
  ['grant execute on function private.seed_legacy_identities() to public', 'public-execute'],
  ['alter table public.shows disable row level security', 'rls-disabled'],
  ['alter function public.claim_my_legacy_identities() reset search_path', 'definer-search-path'],
]
const missed = tamper.filter(([sql, cat]) => !hit(viol(sql), cat)).map(([sql]) => sql)
rec('LR-55', 'ACL guard, negative: unauthorized table, column and routine grants, anon and PUBLIC access, the private schema, disabled RLS and a lost search_path are each detected on the existing objects',
  missed.length === 0, missed.length ? 'missed: ' + missed.join('; ') : `${tamper.length} of ${tamper.length} detected`)
rec('LR-56', 'ACL guard leaves nothing behind: the probe objects are gone and the fresh database still passes',
  rows(`select 1 from pg_class where relname like 'zz\\_%'`).length === 0 && aclViolations(collectAcl()).length === 0)

// ---------------------------------------------------------------- Invite only
const pub =await rpc('get_registration_mode', {})
rec('LR-01', 'the signed-out auth pages can read the mode (anon RPC) and it is Invite only', pub.status === 200 && JSON.stringify(pub.json).includes('invite_only'), JSON.stringify(pub.json))

const before = userCount()
const bare = await signup(`nobody-${rand()}@example.test`, password())
rec('LR-02', 'Invite only: a direct signup request with no invitation is refused by the real Auth service and creates nothing',
  bare.status >= 400 && /valid invitation/i.test(message(bare)) && userCount() === before, `${bare.status} ${message(bare).slice(0, 80)}`)

const emA = `member-a-${rand()}@example.test`, tokA = 'tok-' + rand(12)
addInvitation(emA, tokA)
const wrong = await signup(emA, password(), 'wrong-token')
const missing = await signup(emA, password())
rec('LR-03', 'Invite only: a wrong token and a missing token are both refused, and the invitation stays unused',
  wrong.status >= 400 && missing.status >= 400 && userCount() === before && invitation(emA).used_at === null, `${wrong.status}/${missing.status}`)

const emX = `expired-${rand()}@example.test`, emR = `revoked-${rand()}@example.test`
addInvitation(emX, 'tx', { expired: true }); addInvitation(emR, 'tr', { revoked: true })
const ex = await signup(emX, password(), 'tx'), rv = await signup(emR, password(), 'tr')
rec('LR-04', 'Invite only: an expired and a revoked invitation are refused', ex.status >= 400 && rv.status >= 400 && userCount() === before, `${ex.status}/${rv.status}`)

await clearMail()
const passA = password()
const okA = await signup(emA, passA, tokA)
const uA = userByEmail(emA)
rec('LR-05', 'Invite only: a valid invitation and token create an unverified account, a profile, a consumed invitation, and the token is not persisted',
  okA.status === 200 && uA?.profiles === 1 && !JSON.stringify(uA.raw_user_meta_data).includes('invite_token') && invitation(emA).used_by === uA.id && uA.email_confirmed_at === null,
  `status ${okA.status}`)
const early = await signIn(emA, passA)
rec('LR-06', 'the account cannot sign in before verifying its email', early.status >= 400 && /confirm/i.test(message(early)), `${early.status} ${message(early).slice(0, 60)}`)
const mailA = await mailLink(emA)
rec('LR-07a', 'the verification email arrives in the local inbox, addressed to that member', Boolean(mailA?.link), `subject "${mailA?.subject}"`)
const verA = mailA?.link ? await follow(mailA.link) : null
const siA = await signIn(emA, passA)
rec('LR-07b', 'following the verification link confirms the email and the member signs in, with the same account id',
  Boolean(verA?.access_token) && siA.status === 200 && siA.id === uA.id && userByEmail(emA).email_confirmed_at !== null, `redirect ${verA?.status}`)
const reuse = mailA?.link ? await follow(mailA.link) : null
rec('LR-07c', 'the verification link cannot be used a second time', Boolean(reuse) && !reuse.access_token, `error ${reuse?.error}`)

const dup = await signup(emA, password(), tokA)
const second = await signup(`other-${rand()}@example.test`, password(), tokA)
rec('LR-08', 'Invite only: the consumed invitation cannot be reused (same email or another email)', userCount() === 1 && second.status >= 400, `repeat ${dup.status}, other ${second.status}`)

const emM = `Mixed.Case-${rand()}@Example.Test`, tokM = 'tok-' + rand(12)
addInvitation(emM, tokM)
const mixed = await provision(emM, { token: tokM })
rec('LR-09', 'Invite only: email case is normalised, so a mixed-case address matches its invitation and verifies', mixed.signIn?.status === 200 && userByEmail(emM)?.profiles === 1)

const anon = await auth('/signup', { method: 'POST', body: {} })
rec('LR-10', 'an anonymous sign-up is refused', anon.status >= 400 && userCount() === 2, `${anon.status} ${message(anon).slice(0, 60)}`)

// ordinary member provisioning (A)
const adminCheck = rows(`select 1 from public.app_admins where user_id = '${uA.id}'`)
const profA = await rest('/profiles?select=id,display_name&limit=10', { token: siA.token })
const adminTable = await rest('/app_admins?select=*', { token: siA.token })
const hijack = await rest(`/profiles?id=neq.${uA.id}`, { method: 'PATCH', body: { display_name: 'hijack' }, token: siA.token, headers: { Prefer: 'return=representation' } })
rec('LR-11', 'ordinary provisioning: a verified member is not an administrator, reads profiles, cannot read the admin table and cannot edit others',
  adminCheck.length === 0 && profA.status === 200 && profA.json.length >= 1 && (adminTable.status >= 400 || (Array.isArray(adminTable.json) && adminTable.json.length === 0)) && Array.isArray(hijack.json) && hijack.json.length === 0,
  `profiles ${profA.json?.length}, admin table ${adminTable.status}`)

// B-22: a member reads only their own earned badges through the real Data API (secret metadata included).
const uM = mixed.signIn
psql(`insert into public.user_badges (user_id, badge_key, metadata) values
  ('${uA.id}', 'first_show', null), ('${uA.id}', 'secret_fixture', '{"artist_name":"Fixture A"}'),
  ('${uM.id}', 'secret_fixture', '{"artist_name":"Fixture M"}');
  insert into public.user_badges (legacy_user_name, badge_key) values ('Unclaimed Fixture', 'shows_5')`)
const badgesA = await rest('/user_badges?select=user_id,badge_key,metadata', { token: siA.token })
const badgesM = await rest('/user_badges?select=user_id,badge_key,metadata', { token: uM.token })
const badgesOther = await rest(`/user_badges?select=badge_key,metadata&user_id=eq.${uM.id}`, { token: siA.token })
const badgeWrite = await rest('/user_badges', { method: 'POST', body: { user_id: uA.id, badge_key: 'shows_10' }, token: siA.token })
rec('LR-11b', 'a member reads only their own badge rows through the Data API (other members secret keys and metadata, and unclaimed rows, are invisible) and cannot write badges',
  badgesA.status === 200 && badgesA.json.length === 2 && badgesA.json.every((b) => b.user_id === uA.id) &&
  badgesM.status === 200 && badgesM.json.length === 1 && badgesM.json[0].user_id === uM.id &&
  badgesOther.status === 200 && badgesOther.json.length === 0 && badgeWrite.status >= 400 &&
  Number(psql('select count(*) from public.user_badges')) === 4,
  `A sees ${badgesA.json?.length}, M sees ${badgesM.json?.length}, A reading M's rows ${badgesOther.json?.length}, write ${badgeWrite.status}`)
psql('delete from public.user_badges')

// Phase 4A: ticket status through the real Data API as two real members (privacy is enforced by the database).
const TS = psql(`insert into public.shows (title, date_time, venue, time_local) values ('Ticket Fixture', now() + interval '20 days', 'V', '20:00') returning id`).split('\n')[0]
const TS2 = psql(`insert into public.shows (title, date_time, venue, time_local) values ('Ticket Fixture 2', now() + interval '21 days', 'V', '20:00') returning id`).split('\n')[0]
const saveTicket = (token, show, status, provider = null, access = null) => rpc('save_my_ticket', { p_show_id: show, p_status: status, p_provider: provider, p_access: access }, token)
const sA = await saveTicket(siA.token, TS, 'secured', 'axs')
const sM = await saveTicket(uM.token, TS, 'not_yet', null, 'email')
const statusAsM = await rest(`/show_ticket_status?select=*&show_id=eq.${TS}`, { token: uM.token })
const privAsM = await rest(`/show_ticket_private?select=*&show_id=eq.${TS}`, { token: uM.token })
const privAsA = await rest(`/show_ticket_private?select=*&show_id=eq.${TS}`, { token: siA.token })
const embedAsM = await rest(`/shows?select=id,show_ticket_status(user_id,status),show_ticket_private(question_state,provider_override,access_method)&id=eq.${TS}`, { token: uM.token })
const embedAsA = await rest(`/shows?select=id,show_ticket_status(user_id,status),show_ticket_private(question_state,provider_override,access_method)&id=eq.${TS}`, { token: siA.token })
rec('LR-11c', 'ticket status through the Data API: another member reads the status of both members but only the shared columns, and none of the private details, directly or through the embed the app uses',
  sA.status < 300 && sM.status < 300 &&
  statusAsM.status === 200 && statusAsM.json.length === 2 && statusAsM.json.every((r) => Object.keys(r).sort().join() === 'show_id,status,user_id') &&
  privAsM.status === 200 && privAsM.json.length === 1 && privAsM.json[0].access_method === 'email' && privAsA.json.length === 1 && privAsA.json[0].provider_override === 'axs' &&
  embedAsM.json[0].show_ticket_status.length === 2 && embedAsM.json[0].show_ticket_private.length === 1 && embedAsM.json[0].show_ticket_private[0].access_method === 'email' &&
  embedAsA.json[0].show_ticket_private.length === 1 && embedAsA.json[0].show_ticket_private[0].provider_override === 'axs',
  `M sees ${statusAsM.json?.length} status rows, ${privAsM.json?.length} private (own); embed private rows M ${embedAsM.json?.[0]?.show_ticket_private?.length} A ${embedAsA.json?.[0]?.show_ticket_private?.length}`)
const patchOther = await rest(`/show_ticket_status?user_id=eq.${siA.id}&show_id=eq.${TS}`, { method: 'PATCH', body: { status: 'not_yet' }, token: uM.token, headers: { Prefer: 'return=representation' } })
const deleteOther = await rest(`/show_ticket_status?user_id=eq.${siA.id}&show_id=eq.${TS}`, { method: 'DELETE', token: uM.token, headers: { Prefer: 'return=representation' } })
const forgeStatus = await rest('/show_ticket_status', { method: 'POST', body: { show_id: TS2, user_id: siA.id, status: 'secured' }, token: uM.token })
const forgePrivate = await rest('/show_ticket_private', { method: 'POST', body: { show_id: TS2, user_id: siA.id, question_state: 'dismissed' }, token: uM.token })
const patchPrivate = await rest(`/show_ticket_private?user_id=eq.${siA.id}`, { method: 'PATCH', body: { provider_override: null }, token: uM.token, headers: { Prefer: 'return=representation' } })
const readPrivateColumnOnStatus = await rest(`/show_ticket_status?select=provider_override&show_id=eq.${TS}`, { token: uM.token })
const readTimestampOnStatus = await rest(`/show_ticket_status?select=updated_at&show_id=eq.${TS}`, { token: uM.token })
const writeTimestampOnStatus = await rest('/show_ticket_status', { method: 'POST', body: { show_id: TS2, user_id: uM.id, status: 'secured', updated_at: '2020-01-01T00:00:00Z' }, token: uM.token })
const privOwnTimestamps = await rest(`/show_ticket_private?select=created_at,updated_at&show_id=eq.${TS}`, { token: uM.token })
const privOtherTimestamps = await rest(`/show_ticket_private?select=created_at,updated_at&user_id=eq.${siA.id}&show_id=eq.${TS}`, { token: uM.token })
const reopen = await rest(`/show_ticket_private?show_id=eq.${TS}`, { method: 'DELETE', token: siA.token, headers: { Prefer: 'return=representation' } })
rec('LR-11d', 'ticket status through the Data API: another member cannot change, delete or forge a record (status or private), cannot reach private columns or any timestamp through the shared relation, private timestamps are owner-only, and an owner cannot delete the private row',
  Array.isArray(patchOther.json) && patchOther.json.length === 0 && Array.isArray(deleteOther.json) && deleteOther.json.length === 0 &&
  forgeStatus.status >= 400 && forgePrivate.status >= 400 && Array.isArray(patchPrivate.json) && patchPrivate.json.length === 0 &&
  readPrivateColumnOnStatus.status >= 400 && reopen.status >= 400 &&
  readTimestampOnStatus.status >= 400 && writeTimestampOnStatus.status >= 400 &&
  privOwnTimestamps.status === 200 && privOwnTimestamps.json.length === 1 && privOwnTimestamps.json[0].updated_at && privOtherTimestamps.status === 200 && privOtherTimestamps.json.length === 0 &&
  one(`select status from public.show_ticket_status where user_id = '${siA.id}' and show_id = '${TS}'`).status === 'secured' &&
  Number(psql(`select count(*) from public.show_ticket_status where show_id = '${TS2}'`)) === 0 && Number(psql(`select count(*) from public.show_ticket_private where show_id = '${TS2}'`)) === 0,
  `patch ${patchOther.json?.length}, delete ${deleteOther.json?.length}, forge ${forgeStatus.status}/${forgePrivate.status}, column ${readPrivateColumnOnStatus.status}, timestamp read/write ${readTimestampOnStatus.status}/${writeTimestampOnStatus.status}, own/other private timestamps ${privOwnTimestamps.json?.length}/${privOtherTimestamps.json?.length}, reopen ${reopen.status}`)
const anonStatus = await rest('/show_ticket_status?select=*')
const anonPrivate = await rest('/show_ticket_private?select=*')
const anonRpc = await saveTicket(undefined, TS, 'secured')
rec('LR-11e', 'ticket status through the Data API: an anonymous caller can neither read either relation nor call the save function', anonStatus.status >= 400 && anonPrivate.status >= 400 && anonRpc.status >= 400,
  `${anonStatus.status} ${anonPrivate.status} ${anonRpc.status}`)
const dismissA = await rest('/show_ticket_private?on_conflict=show_id,user_id', { method: 'POST', body: { show_id: TS2, user_id: siA.id, question_state: 'dismissed' }, token: siA.token, headers: { Prefer: 'resolution=ignore-duplicates,return=minimal' } })
const dismissAgain = await rest('/show_ticket_private?on_conflict=show_id,user_id', { method: 'POST', body: { show_id: TS2, user_id: siA.id, question_state: 'dismissed' }, token: siA.token, headers: { Prefer: 'resolution=ignore-duplicates,return=minimal' } })
const afterDismiss = await saveTicket(siA.token, TS2, 'secured')
const badStatus = await saveTicket(siA.token, TS, 'bogus')
const badShow = await saveTicket(siA.token, '00000000-0000-4000-8000-000000000000', 'secured')
rec('LR-11f', 'ticket question through the Data API: dismissal is stored once without creating a status, a later manual save keeps it dismissed, and a refused or partial save leaves nothing behind (atomic RPC)',
  dismissA.status < 300 && dismissAgain.status < 300 && afterDismiss.status < 300 &&
  one(`select question_state from public.show_ticket_private where user_id = '${siA.id}' and show_id = '${TS2}'`).question_state === 'dismissed' &&
  one(`select status from public.show_ticket_status where user_id = '${siA.id}' and show_id = '${TS2}'`).status === 'secured' &&
  badStatus.status >= 400 && badShow.status >= 400 && one(`select status from public.show_ticket_status where user_id = '${siA.id}' and show_id = '${TS}'`).status === 'secured' &&
  Number(psql(`select count(*) from public.show_ticket_private where show_id = '00000000-0000-4000-8000-000000000000'`)) === 0,
  `dismiss ${dismissA.status}/${dismissAgain.status}, save ${afterDismiss.status}, bad status ${badStatus.status}, bad show ${badShow.status}`)
// Not Going resets the shared ticket status in the same transaction as the RSVP (DEC-126, MIG-023), as two real members.
const setRsvp = (token, show, status) => rpc('set_my_rsvp', { p_show_id: show, p_status: status }, token)
psql(`insert into public.show_costs (show_id, user_id, category, amount_minor) values ('${TS}', '${siA.id}', 'ticket', 7000)`)
await saveTicket(siA.token, TS, 'secured', 'axs')
await saveTicket(uM.token, TS, 'not_yet', null, 'email')
const aGoing = await setRsvp(siA.token, TS, 'going')
const aMaybe = await setRsvp(siA.token, TS, 'maybe')
const afterMaybe = one(`select status from public.show_ticket_status where user_id = '${siA.id}' and show_id = '${TS}'`).status
const aNotGoing = await setRsvp(siA.token, TS, 'not_going')
const afterNotGoing = {
  status: Number(psql(`select count(*) from public.show_ticket_status where user_id = '${siA.id}' and show_id = '${TS}'`)),
  priv: one(`select question_state, provider_override from public.show_ticket_private where user_id = '${siA.id}' and show_id = '${TS}'`),
  costs: Number(psql(`select count(*) from public.show_costs where user_id = '${siA.id}' and show_id = '${TS}'`)),
  rsvp: one(`select status from public.rsvps where user_id = '${siA.id}' and show_id = '${TS}'`).status,
  other: one(`select status from public.show_ticket_status where user_id = '${uM.id}' and show_id = '${TS}'`).status,
  otherPriv: one(`select access_method from public.show_ticket_private where user_id = '${uM.id}' and show_id = '${TS}'`).access_method,
}
const aBackToGoing = await setRsvp(siA.token, TS, 'going')
const stayedUnset = Number(psql(`select count(*) from public.show_ticket_status where user_id = '${siA.id}' and show_id = '${TS}'`)) === 0
const stillReopened = one(`select question_state from public.show_ticket_private where user_id = '${siA.id}' and show_id = '${TS}'`).question_state === 'reopened'
await saveTicket(siA.token, TS, 'secured', 'axs')
const answeredAgain = one(`select question_state, provider_override from public.show_ticket_private where user_id = '${siA.id}' and show_id = '${TS}'`)
await rest(`/rsvps?show_id=eq.${TS}&user_id=eq.${siA.id}`, { method: 'DELETE', token: siA.token })
const clearedKeepsStatus = one(`select status from public.show_ticket_status where user_id = '${siA.id}' and show_id = '${TS}'`).status === 'secured'
const mNotGoing = await setRsvp(uM.token, TS, 'not_going')
const anonRsvp = await setRsvp(undefined, TS, 'not_going')
const badRsvp = await setRsvp(siA.token, TS, 'bogus')
const nullRsvp = await setRsvp(siA.token, TS, null)
rec('LR-11g', 'Not Going through the Data API: one call saves the RSVP, clears only the caller own shared ticket status and reopens the question (MIG-025), keeping the private provider, expenses and every other member; Going and Maybe, a cleared RSVP and a return to Going leave status as it is; answering again resolves the question and keeps the provider; anonymous and invalid calls change nothing',
  [aGoing, aMaybe, aNotGoing, aBackToGoing, mNotGoing].every((r) => r.status < 300) && afterMaybe === 'secured' &&
  afterNotGoing.status === 0 && afterNotGoing.priv.provider_override === 'axs' && afterNotGoing.priv.question_state === 'reopened' && stillReopened &&
  answeredAgain.question_state === 'answered' && answeredAgain.provider_override === 'axs' &&
  afterNotGoing.costs === 1 && afterNotGoing.rsvp === 'not_going' && afterNotGoing.other === 'not_yet' && afterNotGoing.otherPriv === 'email' &&
  stayedUnset && clearedKeepsStatus &&
  Number(psql(`select count(*) from public.show_ticket_status where user_id = '${uM.id}' and show_id = '${TS}'`)) === 0 &&
  one(`select status from public.show_ticket_status where user_id = '${siA.id}' and show_id = '${TS}'`).status === 'secured' &&
  anonRsvp.status >= 400 && badRsvp.status >= 400 && nullRsvp.status >= 400,
  `going ${aGoing.status}, maybe ${aMaybe.status} (status ${afterMaybe}), not going ${aNotGoing.status} (status rows ${afterNotGoing.status}), anon ${anonRsvp.status}, invalid ${badRsvp.status}/${nullRsvp.status}`)
// Reopened question: dismissal, ownership and value limits through the real Data API (MIG-025, DEC-129).
const qBefore = one(`select question_state from public.show_ticket_private where user_id = '${siA.id}' and show_id = '${TS2}'`).question_state
const qNotGoing = await setRsvp(siA.token, TS2, 'not_going')
const qReopened = { state: one(`select question_state from public.show_ticket_private where user_id = '${siA.id}' and show_id = '${TS2}'`).question_state,
  status: Number(psql(`select count(*) from public.show_ticket_status where user_id = '${siA.id}' and show_id = '${TS2}'`)) }
const qIgnore = await rest('/show_ticket_private?on_conflict=show_id,user_id', { method: 'POST', body: { show_id: TS2, user_id: siA.id, question_state: 'dismissed' }, token: siA.token, headers: { Prefer: 'resolution=ignore-duplicates,return=minimal' } })
const qStillReopened = one(`select question_state from public.show_ticket_private where user_id = '${siA.id}' and show_id = '${TS2}'`).question_state === 'reopened'
const qOtherPatch = await rest(`/show_ticket_private?show_id=eq.${TS2}&user_id=eq.${siA.id}`, { method: 'PATCH', body: { question_state: 'dismissed' }, token: uM.token, headers: { Prefer: 'return=representation' } })
const qBadValue = await rest(`/show_ticket_private?show_id=eq.${TS2}&user_id=eq.${siA.id}`, { method: 'PATCH', body: { question_state: 'bogus' }, token: siA.token, headers: { Prefer: 'return=representation' } })
const qMoveRow = await rest(`/show_ticket_private?show_id=eq.${TS2}&user_id=eq.${siA.id}`, { method: 'PATCH', body: { user_id: uM.id }, token: siA.token, headers: { Prefer: 'return=representation' } })
const qNotReopenedYet = one(`select question_state from public.show_ticket_private where user_id = '${siA.id}' and show_id = '${TS2}'`).question_state === 'reopened'
const qDismiss = await rest(`/show_ticket_private?show_id=eq.${TS2}&user_id=eq.${siA.id}&question_state=eq.reopened`, { method: 'PATCH', body: { question_state: 'dismissed' }, token: siA.token, headers: { Prefer: 'return=representation' } })
rec('LR-11i', 'reopened question through the Data API: Not Going reopens a dismissed question and clears the status; a duplicate dismissal insert leaves it reopened; another member cannot change it (0 rows); an invalid state and a changed owner are refused; the owner can dismiss it again and nothing else of theirs changes',
  qBefore === 'dismissed' && qNotGoing.status < 300 && qReopened.state === 'reopened' && qReopened.status === 0 && qIgnore.status < 300 && qStillReopened &&
  qOtherPatch.status < 300 && Array.isArray(qOtherPatch.json) && qOtherPatch.json.length === 0 && qBadValue.status >= 400 && qMoveRow.status >= 400 && qNotReopenedYet &&
  qDismiss.status < 300 && qDismiss.json?.[0]?.question_state === 'dismissed' &&
  one(`select question_state from public.show_ticket_private where user_id = '${siA.id}' and show_id = '${TS2}'`).question_state === 'dismissed' &&
  Number(psql(`select count(*) from public.show_ticket_private where user_id = '${uM.id}' and show_id = '${TS2}'`)) === 0,
  `before ${qBefore}, not going ${qNotGoing.status} -> ${JSON.stringify(qReopened)}, ignore ${qIgnore.status}, other ${qOtherPatch.status}/${qOtherPatch.json?.length}, bad ${qBadValue.status}, move ${qMoveRow.status}, dismiss ${qDismiss.status}`)
// Past-show validation inside set_my_rsvp (MIG-023), as real members through the Data API.
const TSP = psql(`insert into public.shows (title, date_time, venue, time_local) values ('Past Ticket Fixture', now() - interval '5 days', 'V', '20:00') returning id`).split('\n')[0]
await saveTicket(siA.token, TSP, 'secured', 'axs')
const pastGoing = await setRsvp(siA.token, TSP, 'going')
const pastMaybe = await setRsvp(siA.token, TSP, 'maybe')
const pastNotGoing = await setRsvp(siA.token, TSP, 'not_going')
const pastFirstNotGoing = await setRsvp(uM.token, TSP, 'not_going')
const pastGhost = await setRsvp(siA.token, '00000000-0000-4000-8000-000000000000', 'going')
const pastAfter = { rsvp: one(`select status from public.rsvps where user_id = '${siA.id}' and show_id = '${TSP}'`).status,
  status: one(`select status from public.show_ticket_status where user_id = '${siA.id}' and show_id = '${TSP}'`).status,
  mRows: Number(psql(`select count(*) from public.rsvps where user_id = '${uM.id}' and show_id = '${TSP}'`)),
  ghostRows: Number(psql(`select count(*) from public.rsvps where show_id = '00000000-0000-4000-8000-000000000000'`)) }
const upcomingAfterRefusal = await setRsvp(siA.token, TS2, 'not_going')
rec('LR-11h', 'past-show RSVP through the Data API: historical Going is accepted; Maybe and Not Going are refused (PostgREST 4xx) and neither the attendance row nor the ticket status changes; a missing show is refused and writes nothing; an upcoming Not Going still works',
  pastGoing.status < 300 && pastMaybe.status >= 400 && pastNotGoing.status >= 400 && pastFirstNotGoing.status >= 400 && pastGhost.status >= 400 &&
  /55000|past shows/.test(JSON.stringify(pastNotGoing.json)) && /P0002|not found/i.test(JSON.stringify(pastGhost.json)) &&
  pastAfter.rsvp === 'going' && pastAfter.status === 'secured' && pastAfter.mRows === 0 && pastAfter.ghostRows === 0 && upcomingAfterRefusal.status < 300,
  `going ${pastGoing.status}, maybe ${pastMaybe.status}, not going ${pastNotGoing.status}, first not going ${pastFirstNotGoing.status}, ghost ${pastGhost.status}, after ${JSON.stringify(pastAfter)}`)
psql('delete from public.show_ticket_status; delete from public.show_ticket_private; delete from public.shows')

// legacy isolation inside Invite only
const lgA = psql(`insert into public.legacy_identities (legacy_name) values ('Legacy Fixture Invited') returning id`).split('\n')[0]
const emL = `legacy-${rand()}@example.test`, tokL = 'tok-' + rand(12)
const invL = addInvitation(emL, tokL)
psql(`insert into public.invitation_legacy_identities (invitation_id, legacy_identity_id) values ('${invL}', '${lgA}')`)
const prL = await provision(emL, { token: tokL })
const claimL = await rpc('claim_my_legacy_identities', {}, prL.signIn?.token)
rec('LR-12', 'legacy identity: an invited, verified member claims exactly the identity mapped to their invitation',
  claimL.json?.identities_newly_claimed === 1 && one(`select user_id from public.legacy_identities where id = '${lgA}'`).user_id === userByEmail(emL).id, JSON.stringify(claimL.json).slice(0, 90))

// ---------------------------------------------------------------- admin and policy changes
const emAdmin = `admin-${rand()}@example.test`, tokAdmin = 'tok-' + rand(12)
addInvitation(emAdmin, tokAdmin)
const adm = await provision(emAdmin, { token: tokAdmin })
psql(`insert into public.app_admins (user_id) values ('${userByEmail(emAdmin).id}')`)
const T = adm.signIn.token
const settings0 = await rpc('get_registration_settings', {}, T)
// A stale revision is answered at once with HTTP 409 (PT409). SQLSTATE 40001 would be retried by PostgREST until the gateway timed out (504 after 60 s).
const t1 = Date.now()
const quick = await setMode(T, 'open', 99)
rec('LR-44', 'a stale revision answers at once with HTTP 409 and the settings-changed message', quick.status === 409 && /changed/i.test(message(quick)) && Date.now() - t1 < 3000, `${quick.status} in ${Date.now() - t1} ms`)
const notAdmin = await setMode(siA.token, 'open', 0)
const stale = await setMode(T, 'open', 99)
const bad = await setMode(T, 'sideways', 0)
rec('LR-20', 'policy change: a member cannot change the mode, a stale revision and an invalid mode are refused, and the mode is unchanged',
  notAdmin.status >= 400 && /Administrator/i.test(message(notAdmin)) && stale.status >= 400 && /changed/i.test(message(stale)) && bad.status >= 400 && mode().mode === 'invite_only', `${notAdmin.status}/${stale.status}/${bad.status}`)

// Phase 5C (MIG-028): show series through the real Data API as two real members and an administrator.
const SS1 = psql(`insert into public.shows (title, date_time, venue, time_local) values ('Series Fixture 1', now() + interval '30 days', 'V', '20:00') returning id`).split('\n')[0]
const SS2 = psql(`insert into public.shows (title, date_time, venue, time_local) values ('Series Fixture 2', now() - interval '30 days', 'V', '20:00') returning id`).split('\n')[0]
psql(`insert into public.rsvps (show_id, user_id, status) values ('${SS1}', '${siA.id}', 'going'), ('${SS2}', '${siA.id}', 'going');
  insert into public.show_costs (show_id, user_id, category, amount_minor) values ('${SS1}', '${siA.id}', 'ticket', 8800)`)
const serviceRecords = () => JSON.stringify([rows('select * from public.rsvps order by show_id, user_id'), rows('select * from public.show_costs order by show_id, user_id, category'), rows('select * from public.user_badges order by 1, 2')])
const seriesBefore = serviceRecords()
const prefer = { Prefer: 'return=representation' }
const mkSeries = await rest('/show_series', { method: 'POST', body: { name: 'Fixture Tour', description: 'Two nights' }, token: siA.token, headers: prefer })
const serId = mkSeries.json?.[0]?.id
const forgedId = await rest('/show_series', { method: 'POST', body: { id: '30000000-0000-4000-8000-000000000001', name: 'Forged id' }, token: siA.token, headers: prefer })
const badArtwork = await rest('/show_series', { method: 'POST', body: { name: 'Bad art', artwork_url: 'https://example.com/a.png' }, token: siA.token, headers: prefer })
const otherStoreArtwork = await rest('/show_series', { method: 'POST', body: { name: 'Other store', artwork_url: 'https://otherstore123.public.blob.vercel-storage.com/a.png' }, token: siA.token, headers: prefer })
const emptyName = await rest('/show_series', { method: 'POST', body: { name: '   ' }, token: siA.token, headers: prefer })
const anonSeries = await rest('/show_series?select=*')
const assign = await rest(`/shows?id=in.(${SS1},${SS2})`, { method: 'PATCH', body: { series_id: serId }, token: siA.token, headers: prefer })
const serEmbed = await rest(`/shows?select=id,series_id,series:show_series(id,name,description,artwork_url)&series_id=eq.${serId}&order=date_time`, { token: uM.token })
const mEdit = await rest(`/show_series?id=eq.${serId}`, { method: 'PATCH', body: { name: 'Fixture Tour (edited by member two)' }, token: uM.token, headers: prefer })
const mDelete = await rest(`/show_series?id=eq.${serId}`, { method: 'DELETE', token: uM.token, headers: prefer })
const mDetach = await rest(`/shows?id=eq.${SS2}`, { method: 'PATCH', body: { series_id: null }, token: uM.token, headers: prefer })
const mReattach = await rest(`/shows?id=eq.${SS2}`, { method: 'PATCH', body: { series_id: serId }, token: uM.token, headers: prefer })
const ghostSeries = await rest(`/shows?id=eq.${SS1}`, { method: 'PATCH', body: { series_id: '30000000-0000-4000-8000-0000000000ff' }, token: siA.token, headers: prefer })
const serAssigned = serviceRecords() === seriesBefore
const aDelete = await rest(`/show_series?id=eq.${serId}`, { method: 'DELETE', token: T, headers: prefer })
rec('LR-11j', 'series through the Data API: a member creates one (id, bad artwork host, another Blob store and an empty name are refused; anonymous cannot read), assigns shows, a second member sees it embedded, edits it and detaches and re-attaches a show; a member cannot delete it; an administrator can, which detaches the shows and changes no RSVP, expense or badge',
  mkSeries.status === 201 && Boolean(serId) && forgedId.status >= 400 && badArtwork.status >= 400 && otherStoreArtwork.status >= 400 && emptyName.status >= 400 && anonSeries.status >= 400 &&
  assign.status < 300 && assign.json?.length === 2 &&
  serEmbed.status === 200 && serEmbed.json?.length === 2 && serEmbed.json.every((show) => show.series?.id === serId && show.series.name === 'Fixture Tour') &&
  mEdit.status < 300 && mEdit.json?.length === 1 && mDelete.status < 300 && mDelete.json?.length === 0 &&
  mDetach.json?.length === 1 && mReattach.json?.length === 1 && ghostSeries.status >= 400 && serAssigned &&
  aDelete.status < 300 && aDelete.json?.length === 1 &&
  Number(psql(`select count(*) from public.shows where id in ('${SS1}', '${SS2}') and series_id is null`)) === 2 && serviceRecords() === seriesBefore,
  `create ${mkSeries.status}, forged id ${forgedId.status}, bad art ${badArtwork.status}/${otherStoreArtwork.status}, empty ${emptyName.status}, anon ${anonSeries.status}, assign ${assign.json?.length}, embed ${serEmbed.json?.length}, member edit ${mEdit.json?.length}, member delete ${mDelete.json?.length}, admin delete ${aDelete.json?.length}`)
psql(`delete from public.rsvps where show_id in ('${SS1}', '${SS2}'); delete from public.show_costs where show_id in ('${SS1}', '${SS2}'); delete from public.shows where id in ('${SS1}', '${SS2}')`)

// ---------------------------------------------------------------- Open
const toOpen = await setMode(T, 'open', settings0.json.revision)
rec('LR-21', 'an administrator switches to Open through the audited setter (revision and audit row)', toOpen.status === 200 && mode().mode === 'open' && rows('select * from private.registration_policy_audit').length === 1)

const emO = `open-${rand()}@example.test`
const openMember = await provision(emO)
rec('LR-22', 'Open: a direct signup with no invitation succeeds, the email still has to be verified, and a profile is created (not an administrator)',
  openMember.signup.status === 200 && Boolean(openMember.verified?.access_token) && openMember.signIn.status === 200 && userByEmail(emO).profiles === 1 && rows(`select 1 from public.app_admins where user_id = '${userByEmail(emO).id}'`).length === 0)
const openUnverified = `open-unv-${rand()}@example.test`, ps = password()
await signup(openUnverified, ps)
const unv = await signIn(openUnverified, ps)
rec('LR-23', 'Open: an unverified account still cannot sign in', unv.status >= 400, `${unv.status}`)
const anonOpen = await auth('/signup', { method: 'POST', body: {} })
rec('LR-24', 'Open: an anonymous sign-up is still refused', anonOpen.status >= 400, `${anonOpen.status}`)

// invitation preservation and legacy isolation in Open
const lgB = psql(`insert into public.legacy_identities (legacy_name) values ('Legacy Fixture Preserved') returning id`).split('\n')[0]
const emY = `preserved-${rand()}@example.test`, tokY = 'tok-' + rand(12)
const invY = addInvitation(emY, tokY)
psql(`insert into public.invitation_legacy_identities (invitation_id, legacy_identity_id) values ('${invY}', '${lgB}')`)
const openY = await provision(emY)
const claimY = await rpc('claim_my_legacy_identities', {}, openY.signIn?.token)
const iY = invitation(emY)
rec('LR-25', 'Open: signing up with an address that holds an unused invitation does not consume it (preserved)', openY.signIn?.status === 200 && iY.used_at === null && iY.used_by === null, JSON.stringify(iY).slice(0, 80))
rec('LR-26', 'legacy isolation: an Open member cannot claim the legacy identity mapped to a preserved invitation, and an unrelated Open member cannot either',
  claimY.json?.identities_newly_claimed === 0 && one(`select user_id from public.legacy_identities where id = '${lgB}'`).user_id === null &&
  (await rpc('claim_my_legacy_identities', {}, openMember.signIn.token)).json?.identities_newly_claimed === 0)

// ---------------------------------------------------------------- Closed and existing-member recovery
const s1 = (await rpc('get_registration_settings', {}, T)).json
const toClosed = await setMode(T, 'closed', s1.revision)
rec('LR-30', 'an administrator switches to Closed', toClosed.status === 200 && mode().mode === 'closed')
const emC = `closed-${rand()}@example.test`, tokC = 'tok-' + rand(12)
addInvitation(emC, tokC)
const cnt = userCount()
const c1 = await signup(`closed-open-${rand()}@example.test`, password())
const c2 = await signup(emC, password(), tokC)
rec('LR-31', 'Closed: every signup is refused, including an address with a valid invitation and token, and nothing is created',
  c1.status >= 400 && c2.status >= 400 && /closed/i.test(message(c1)) && userCount() === cnt && invitation(emC).used_at === null, `${c1.status}/${c2.status}`)
const stillIn = await signIn(emA, passA)
rec('LR-32', 'Closed: an existing member can still sign in', stillIn.status === 200 && stillIn.id === uA.id)

await clearMail()
const rec1 = await auth('/recover', { method: 'POST', body: { email: emA } })
const recMail = await mailLink(emA)
rec('LR-33a', 'Closed: an existing member can request a recovery email and it arrives', rec1.status === 200 && Boolean(recMail?.link), `subject "${recMail?.subject}"`)
const recFollow = recMail?.link ? await follow(recMail.link) : null
const newPass = password()
const setPw = recFollow?.access_token ? await auth('/user', { method: 'PUT', body: { password: newPass }, token: recFollow.access_token }) : { status: 0 }
const afterRec = await signIn(emA, newPass)
rec('LR-33b', 'Closed: the recovery link signs them in, they set a new password, and they sign in with it as the same account (UUID unchanged)',
  Boolean(recFollow?.access_token) && setPw.status === 200 && afterRec.status === 200 && afterRec.id === uA.id, `redirect ${recFollow?.status}`)
const oldPw = await signIn(emA, passA)
rec('LR-33c', 'the old password no longer works', oldPw.status >= 400)
const cntU = userCount()
await clearMail()
const ghost = await auth('/recover', { method: 'POST', body: { email: `ghost-${rand()}@example.test` } })
await pause(1500)
const ghostMail = (await http(MAIL, '/api/v1/messages', { key: '' })).json?.messages?.length
rec('LR-34', 'Closed: a recovery request for an unknown address creates no account, sends no mail and does not reveal that it is unknown', ghost.status === 200 && userCount() === cntU && ghostMail === 0, `${ghost.status}, mails ${ghostMail}`)

// ---------------------------------------------------------------- Invite only again: legacy claim after invitation
const s2 = (await rpc('get_registration_settings', {}, adm.signIn.token)).json
await setMode(adm.signIn.token, 'invite_only', s2.revision)
rec('LR-35', 'back to Invite only through the setter; the audit trail lists every change in order',
  mode().mode === 'invite_only' && JSON.stringify(rows('select revision, previous_mode, mode from private.registration_policy_audit order by revision').map((r) => `${r.revision}:${r.previous_mode}>${r.mode}`)) === JSON.stringify(['1:invite_only>open', '2:open>closed', '3:closed>invite_only']))

// ---------------------------------------------------------------- concurrency
// (a) two administrators race from the same revision
const emAdmin2 = `admin2-${rand()}@example.test`, tokAdmin2 = 'tok-' + rand(12)
addInvitation(emAdmin2, tokAdmin2)
const adm2 = await provision(emAdmin2, { token: tokAdmin2 })
psql(`insert into public.app_admins (user_id) values ('${userByEmail(emAdmin2).id}')`)
const rev = mode().revision
const [r1, r2] = await Promise.all([setMode(adm.signIn.token, 'open', rev), setMode(adm2.signIn.token, 'closed', rev)])
const winners = [r1, r2].filter((r) => r.status === 200), losers = [r1, r2].filter((r) => r.status >= 400)
rec('LR-40', 'concurrent policy changes from the same revision: exactly one wins, the other is told the settings changed, and the audit trail is contiguous',
  winners.length === 1 && losers.length === 1 && /changed/i.test(message(losers[0])) && mode().revision === rev + 1 &&
  JSON.stringify(rows('select revision from private.registration_policy_audit order by revision').map((r) => r.revision)) === JSON.stringify([1, 2, 3, 4]), `winner mode ${mode().mode}`)

// (b) in-flight signups while the mode flips Open <-> Closed
async function currentRevision() { return mode().revision }
let flipping = true
const modes = []
const flipper = (async () => {
  let next = mode().mode === 'open' ? 'closed' : 'open'
  while (flipping) {
    const r = await setMode(adm.signIn.token, next, await currentRevision())
    if (r.status === 200) { modes.push(next); next = next === 'open' ? 'closed' : 'open' }
    await pause(40)
  }
})()
const burst = Array.from({ length: 24 }, (_, i) => `flip-${i}-${rand(3)}@example.test`)
const flipResults = await Promise.all(burst.map(async (email, i) => { await pause((i % 8) * 25); return { email, res: await signup(email, password()) } }))
flipping = false
await flipper
const created = flipResults.filter((x) => x.res.status === 200), refused = flipResults.filter((x) => x.res.status >= 400)
const inconsistent = flipResults.filter(({ email, res }) => { const u = userByEmail(email); return res.status === 200 ? !(u && u.profiles === 1) : Boolean(u) })
const orphans = one('select count(*)::int c from auth.users u where not exists (select 1 from public.profiles p where p.id = u.id)').c
rec('LR-41', 'in-flight signups while the policy flips between Open and Closed: every request is a complete success or a clean refusal, no account without a profile',
  inconsistent.length === 0 && orphans === 0 && created.length + refused.length === 24 && refused.every((x) => /closed|unavailable/i.test(message(x.res))),
  `${created.length} created, ${refused.length} refused, ${modes.length} flips, orphans ${orphans}`)

// (c) invitation consumed versus revoked at the same time (Invite only)
const finalRev = mode()
if (finalRev.mode !== 'invite_only') await setMode(adm.signIn.token, 'invite_only', finalRev.revision)
const race = Array.from({ length: 24 }, (_, i) => ({ email: `race-${i}-${rand(3)}@example.test`, token: 'tok-' + rand(8) }))
race.forEach((r) => { r.id = addInvitation(r.email, r.token) })
// Revocations are fired asynchronously with a spread of offsets so some land before, some during, some after the signup.
const raced = await Promise.all(race.map(async (r, i) => {
  const [res] = await Promise.all([
    (async () => { await pause(i * 8); return signup(r.email, password(), r.token) })(),
    (async () => { await pause(0); await psqlAsync(`update public.invitations set revoked_at = now() where id = '${r.id}'`) })(),
  ])
  return { ...r, res }
}))
const bad2 = raced.filter((r) => { const u = userByEmail(r.email); const inv = invitation(r.email); return r.res.status === 200 ? !(u && u.profiles === 1 && inv.used_by === u.id && inv.used_at) : Boolean(u) || inv.used_by !== null })
rec('LR-42', 'in-flight invitation: signing up while the invitation is being revoked ends in one consistent state (account and consumed invitation, or no account and an unused one)',
  bad2.length === 0, `${raced.filter((r) => r.res.status === 200).length} accounts, ${raced.filter((r) => r.res.status >= 400).length} refused`)

// (c2) deterministic: a revocation transaction holds the invitation row while the signup is in flight
const held = Array.from({ length: 4 }, (_, i) => ({ email: `held-${i}-${rand(3)}@example.test`, token: 'tok-' + rand(8) }))
held.forEach((r) => { r.id = addInvitation(r.email, r.token) })
const heldOut = await Promise.all(held.map(async (r) => {
  const revoke = psqlAsync(`begin; select 1 from public.invitations where id = '${r.id}' for update; select pg_sleep(1.5); update public.invitations set revoked_at = now() where id = '${r.id}'; commit;`)
  await pause(500)
  const res = await signup(r.email, password(), r.token)
  await revoke
  return { ...r, res }
}))
const badHeld = heldOut.filter((r) => { const u = userByEmail(r.email); const inv = invitation(r.email); return r.res.status === 200 ? !(u && u.profiles === 1 && inv.used_by === u.id) : Boolean(u) || inv.used_by !== null })
rec('LR-42b', 'in-flight invitation, deterministic: the invitation row is locked by a revoking transaction while the signup runs; the outcome is one consistent state, no orphan',
  badHeld.length === 0, `${heldOut.filter((r) => r.res.status === 200).length} accounts, ${heldOut.filter((r) => r.res.status >= 400).length} refused (${message(heldOut[0].res).slice(0, 50)})`)

// (d) bookkeeping
rec('LR-43', 'the policy row and its audit never diverge after all of the above', mode().revision === rows('select max(revision)::int m from private.registration_policy_audit')[0].m, `revision ${mode().revision}`)

const fails = results.filter((r) => r.status === 'FAIL').length
console.log(`\n${results.length - fails} passed, ${fails} failed`)
process.exit(fails ? 1 : 0)
