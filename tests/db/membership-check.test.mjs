// E-01 (V2.3.9): private.is_member() and the three functions under it keep their plans (plpgsql). This proves that only the speed changed: for every kind of
// session and every state of an account they answer, or refuse, exactly what the SQL functions before them did, and no answer is kept from one call to the next.
import { PGlite } from '@electric-sql/pglite'
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto'
import { uuid_ossp } from '@electric-sql/pglite/contrib/uuid_ossp'
import { unaccent } from '@electric-sql/pglite/contrib/unaccent'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import test, { after, before } from 'node:test'
import { installDir } from '../helpers/database/migration-source.mjs'
import { STUBS } from '../helpers/database/supabase-stubs.mjs'
import { seedMembers } from '../helpers/database/synthetic-members.mjs'

const FILE = '20270205000000_membership_check_plans.sql'
const CHANGED = ['account_is_active', 'has_primary_session', 'is_account_holder', 'is_member']
const ADA = 'ce000000-0000-4000-8000-000000000001', BEN = 'ce000000-0000-4000-8000-000000000002', SESSION = 'ce000000-0000-4000-8000-0000000000aa'
const sha = (text) => createHash('sha256').update(text).digest('hex')

const db = new PGlite({ extensions: { pgcrypto, uuid_ossp, unaccent } })
const q = async (sql, params) => (await db.query(sql, params)).rows

const method = (name) => [{ method: name, timestamp: 1796900000 }]
const OPEN = { session_id: SESSION, amr: method('password') }
/** The claims of a token, and whose it is. */
const TOKENS = {
  password: OPEN, oauth: { ...OPEN, amr: method('oauth') }, 'a method as text': { ...OPEN, amr: ['password'] }, 'email link': { ...OPEN, amr: method('otp') },
  'email link and password': { ...OPEN, amr: [...method('otp'), ...method('password')] }, 'no list of methods': { ...OPEN, amr: 'password' }, 'an empty list': { ...OPEN, amr: [] },
  anonymous: { ...OPEN, is_anonymous: true }, 'not a yes or no': { ...OPEN, is_anonymous: 'perhaps' }, 'no session number': { amr: OPEN.amr }, 'not a session number': { ...OPEN, session_id: 'x' },
  'another session': { ...OPEN, session_id: ADA }, 'signed out': null, administrator: { ...OPEN, sub: ADA },
}
const cutoff = `insert into private.session_cutoffs (user_id, ended_at) values ('${BEN}', now())`
const leaving = (key = null, until = 'null') => `insert into private.account_deletions (user_id, by_member, due_at, export_sha256, export_until) values ('${BEN}', true, now() + interval '9 days', ${key ? `'${sha(key)}'` : 'null'}, ${until})`
const STATES = {
  ordinary: 'select 1', 'frozen by Auth': `update auth.users set banned_until = now() + interval '1 day' where id = '${BEN}'`, 'frozen until yesterday': `update auth.users set banned_until = now() - interval '1 day' where id = '${BEN}'`,
  suspended: `insert into private.account_suspensions (user_id, reason) values ('${BEN}', 'x')`, leaving: leaving(), 'leaving, download open': leaving('key', `now() + interval '5 minutes'`),
  'leaving, another key': leaving('other', `now() + interval '5 minutes'`), 'leaving, download over': leaving('key', `now() - interval '5 minutes'`),
  joined: `insert into private.account_consolidations (canonical_user_id, secondary_sha256, ownership_basis, counts) values ('${ADA}', '${sha(BEN)}', 'signed_in_to_both', '{}')`,
  'sessions ended, this one is newer': cutoff, 'sessions ended, this one too': `${cutoff}; delete from auth.sessions where user_id = '${BEN}'`, 'no profile': `delete from public.profiles where id = '${BEN}'`,
}
const ASKED = ['private.is_member()', 'private.is_account_holder()', 'private.has_primary_session()', 'private.is_admin()', `private.account_is_active('${BEN}')`]

const carry = (claims) => q("select set_config('request.jwt.claim.sub', $1, true), set_config('request.jwt.claims', $2, true), set_config('request.headers', $3, true)",
  [claims ? claims.sub ?? BEN : '', claims ? JSON.stringify({ sub: BEN, role: 'authenticated', ...claims }) : '', JSON.stringify({ 'x-show-tracker-export': 'key' })])

/** What each function says, or the code it stops with, for every token in every state. */
async function answers() {
  const found = {}
  for (const [state, change] of Object.entries(STATES)) {
    await db.exec(`begin; ${change}; savepoint s`)
    for (const [token, claims] of Object.entries(TOKENS)) {
      for (const asked of ASKED) {
        await carry(claims)
        found[`${state} | ${token} | ${asked}`] = await q(`select ${asked} a`).then((rows) => rows[0].a, (error) => error.code)
        await db.exec('rollback to savepoint s')
      }
    }
    await db.exec('rollback')
  }
  return found
}
const facts = () => q(`select p.proname, pg_get_function_identity_arguments(p.oid) as arguments, p.prorettype::regtype::text as returns, p.provolatile, p.prosecdef, p.proconfig::text as settings, p.proacl::text as rights, p.proowner::regrole::text as owner,
  obj_description(p.oid) as comment, l.lanname as language from pg_proc p join pg_language l on l.oid = p.prolang where p.pronamespace = 'private'::regnamespace and p.proname = any ($1) order by 1`, [CHANGED])

let then, now, factsThen
before(async () => {
  await db.exec(STUBS)
  const dir = installDir(), files = readdirSync(dir).filter((name) => name.endsWith('.sql')).sort(), run = async (names) => { for (const name of names) await db.exec(readFileSync(join(dir, name), 'utf8')) }
  await run(files.filter((name) => name < FILE))
  await seedMembers(db, [{ id: ADA, email: 'ada@example.test', name: 'Ada' }, { id: BEN, email: 'ben@example.test', name: 'Ben' }], [ADA])
  await q('insert into auth.sessions (id, user_id) values ($1, $2)', [SESSION, BEN])
  then = await answers(); factsThen = await facts()
  await run(files.filter((name) => name >= FILE))
  now = await answers()
})
after(() => db.close())

test('every session in every state of the account gets the answer it got before', () => {
  assert.equal(Object.keys(then).length, Object.keys(STATES).length * Object.keys(TOKENS).length * ASKED.length)
  assert.deepEqual(now, then)
})

test('the answers are the right ones', () => {
  const member = (state, token = 'password') => now[`${state} | ${token} | private.is_member()`]
  assert.deepEqual(Object.keys(STATES).filter((state) => member(state) === true), ['ordinary', 'frozen until yesterday', 'leaving, download open', 'sessions ended, this one is newer'])
  assert.deepEqual(Object.keys(TOKENS).filter((token) => member('ordinary', token) === true),
    ['password', 'oauth', 'a method as text', 'email link and password', 'no session number', 'not a session number', 'another session', 'administrator'])
  // Once sessions of the account were ended, the token has to name one that still exists.
  assert.deepEqual(Object.keys(TOKENS).filter((token) => member('sessions ended, this one is newer', token) === true), ['password', 'oauth', 'a method as text', 'email link and password', 'administrator'])
  assert.equal(member('ordinary', 'not a yes or no'), '22P02')
  assert.equal(now['leaving | password | private.is_account_holder()'], true)
})

test('only the language is new, and a later migration keeps it', async () => {
  const today = await facts()
  assert.deepEqual(today.map((row) => row.proname), CHANGED)
  assert.ok(factsThen.every((row) => row.language === 'sql') && today.every((row) => row.language === 'plpgsql'))
  const rest = (rows) => rows.map((row) => ({ ...row, language: null }))
  assert.deepEqual(rest(today), rest(factsThen))
})

test('no answer is kept: in one connection each change counts at the next question, and so does another token', async () => {
  const asked = async (claims = OPEN) => { await carry(claims); return (await q('select private.is_member() a'))[0].a }
  await db.exec('begin')
  const said = []
  // More than the five calls after which PostgreSQL may settle on one plan.
  for (let i = 0; i < 8; i++) said.push(await asked())
  await db.exec(STATES.suspended); said.push(await asked(), await asked(TOKENS.administrator))
  await db.exec(`delete from private.account_suspensions where user_id = '${BEN}'`); said.push(await asked(), await asked(TOKENS['email link']), await asked())
  await db.exec(STATES['sessions ended, this one too']); said.push(await asked())
  await db.exec('rollback; begin'); said.push(await asked())
  await db.exec(leaving()); said.push(await asked()); await db.exec('rollback')
  assert.deepEqual(said, [...Array(8).fill(true), false, true, true, false, true, false, true, false])
})
