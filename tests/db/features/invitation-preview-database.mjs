import { createHash } from 'node:crypto'
import { dbSession } from '../../helpers/database/db-session.mjs'
import { seedMembers } from '../../helpers/database/synthetic-members.mjs'
// MIG-108: what the invitation page may say about its link (FT-0380). Synthetic data only. The rules under test: each state is told apart;
// an unknown, malformed or orphaned link says nothing at all; a signed-out reader may ask and still reads no invitation; asking changes
// nothing and decides nothing.

const ADA = 'f1080000-0000-4000-8000-0000000000ad'
const KIM = 'f1080000-0000-4000-8000-000000000001' // joined
const LEE = 'f1080000-0000-4000-8000-000000000002' // signed up, address never confirmed
const token = (n) => String(n).repeat(64)
const hash = (t) => createHash('sha256').update(t).digest('hex')

export async function invitationPreviewChecks(db, ok) {
  const { q, one, as, failure } = dbSession(db)
  const step = async (title, fn) => { try { const r = await fn(); ok(title, r === true, r === true ? undefined : JSON.stringify(r)) } catch (e) { await db.exec('rollback').catch(() => {}); ok(title, false, e.stack ?? e.message) } }
  await seedMembers(db, [{ id: ADA, email: 'mig108-0@example.test', name: 'Ada Admin' }, { id: KIM, email: 'mig108-1@example.test', name: 'Kim' }, { id: LEE, email: 'mig108-2@example.test', name: 'Lee' }], [ADA])
  await db.query('update auth.users set email_confirmed_at = now() where id = $1', [KIM])
  await db.query('update auth.users set email_confirmed_at = null where id = $1', [LEE])
  const invite = (t, email, { made = '-1 day', open = '7 days', used = null, revoked = false, by = ADA } = {}) => db.query(
    `insert into public.invitations (email, token_hash, created_by, created_at, expires_at, used_at, used_by, revoked_at)
     values ($1, $2, $3, now() + $4::interval, now() + $5::interval, case when $6::uuid is null then null else now() end, $6, case when $7 then now() end)`,
    [email, hash(t), by, made, open, used, revoked])
  await invite(token(1), 'valid@example.test')
  await invite(token(2), 'expired@example.test', { made: '-9 days', open: '-1 day' })
  await invite(token(3), 'mig108-1@example.test', { used: KIM })
  await invite(token(4), 'mig108-2@example.test', { used: LEE })
  await invite(token(5), 'revoked@example.test', { revoked: true })
  await invite(token(6), 'orphan@example.test', { by: null })
  const ask = (t, role = 'anon') => as(role, null, () => one('select * from public.invitation_preview($1)', [t]))

  await step('each state is told apart, with the inviter, the address and the closing time', async () => {
    const rows = await Promise.all([1, 2, 3, 4, 5].reduce((all, n) => [...all, all.length ? all.at(-1).then(() => ask(token(n))) : ask(token(n))], []))
    return (rows.map((r) => r.state).join() === 'valid,expired,used,pending,revoked' && rows.every((r) => r.inviter === 'Ada Admin' && r.email.endsWith('@example.test') && r.expires_at instanceof Date)) || rows
  })
  await step('an unknown, malformed, missing or upper-case token says nothing but invalid', async () => {
    for (const t of [token(9), 'abc', '', null, `${token(1)} `, 'A'.repeat(64), hash(token(1))]) {
      const r = await ask(t)
      if (r.state !== 'invalid' || r.inviter !== null || r.email !== null || r.expires_at !== null) return [t, r]
    }
    return true
  })
  await step('an inviter whose account is gone is left out; the invitation still works', async () => {
    const r = await ask(token(6))
    return (r.state === 'valid' && r.inviter === null) || r
  })
  await step('a link whose account was removed names nobody', async () => {
    await db.exec('begin')
    await db.query('update public.invitations set used_by = null where token_hash = $1', [hash(token(3))])
    const r = await ask(token(3))
    await db.exec('rollback')
    return (r.state === 'invalid' && r.email === null) || r
  })
  await step('a replaced link stops being recognised', async () => {
    await db.exec('begin')
    await db.query('update public.invitations set token_hash = $1 where token_hash = $2', [hash(token(7)), hash(token(1))])
    const [old, fresh] = [await ask(token(1)), await ask(token(7))]
    await db.exec('rollback')
    return (old.state === 'invalid' && fresh.state === 'valid') || [old, fresh]
  })
  await step('signed out and signed in may ask; the server role and PUBLIC have no use for it; the table stays closed to a signed-out reader', async () => {
    const grants = await one(`select has_function_privilege('anon', f, 'execute') a, has_function_privilege('authenticated', f, 'execute') m, has_function_privilege('service_role', f, 'execute') s, has_function_privilege('public', f, 'execute') p,
      (select prosecdef and provolatile = 's' and proconfig @> array['search_path=""'] from pg_proc where oid = f::regprocedure) d from (select 'public.invitation_preview(text)' f) x`)
    const table = await failure(() => as('anon', null, () => q('select 1 from public.invitations')))
    return (grants.a && grants.m && !grants.s && !grants.p && grants.d && table?.code === '42501') || [grants, table?.code]
  })
  await step('asking writes nothing', async () => {
    const state = () => one('select md5(string_agg(i::text, $1 order by id)) h from public.invitations i', ['|'])
    const before = await state()
    for (const n of [1, 2, 3, 4, 5]) await ask(token(n), 'authenticated')
    return (await state()).h === before.h
  })
}
