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

function psql(sql) {
  const r = spawnSync('docker', ['exec', '-i', DB, 'psql', '-U', 'postgres', '-d', 'postgres', '-At', '-v', 'ON_ERROR_STOP=1'], { input: sql, encoding: 'utf8' })
  if (r.status !== 0) throw new Error('sql failed: ' + r.stderr.slice(0, 300))
  return r.stdout.trim()
}
const psqlAsync = (sql) => new Promise((resolve, reject) => {
  const c = spawn('docker', ['exec', '-i', DB, 'psql', '-U', 'postgres', '-d', 'postgres', '-At', '-v', 'ON_ERROR_STOP=1'])
  let err = ''; c.stderr.on('data', (d) => { err += d }); c.on('close', (code) => (code ? reject(new Error(err.slice(0, 200))) : resolve())); c.stdin.end(sql)
})
const rows = (q) => JSON.parse(psql(`select coalesce(json_agg(t), '[]'::json) from (${q}) t`))
const one = (q) => rows(q)[0]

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

// ---------------------------------------------------------------- Invite only
const pub = await rpc('get_registration_mode', {})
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
