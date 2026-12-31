// V2.3.7 (MIG-175): connecting and removing a way to sign in. Auth's own writes are played by supabase_auth_admin here; what the real Auth server does
// with these refusals is proved in tests/local-auth.
import { randomUUID } from 'node:crypto'
import { seedMembers } from '../../helpers/database/synthetic-members.mjs'
import { accountSessions, sha } from './account-states-database.mjs'

const id = (n) => `ad000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const ADA = id(1), BEN = id(2), CAL = id(3)

export async function signInMethodChecks(db, ok) {
  const { q, one, signIn, call, server, failure } = accountSessions(db)
  const step = async (title, fn) => { try { const r = await fn(); ok(title, r === true, r === true ? undefined : JSON.stringify(r) ?? String(r)) } catch (e) { await db.exec('rollback').catch(() => {}); ok(title, false, e.stack ?? e.message) } }
  const every = (facts) => facts.every(Boolean) || { failed: facts.map((fact, i) => (fact ? null : i)).filter((i) => i !== null) }
  await seedMembers(db, [[ADA, 'ad-ada', 'Ada'], [BEN, 'ad-ben', 'Ben'], [CAL, 'ad-cal', 'Cal']].map(([user, mail, name]) => ({ id: user, email: `${mail}@example.test`, name })), [ADA])
  await q(`update auth.users set email_confirmed_at = now(), encrypted_password = 'hash'`)
  await q(`insert into auth.identities (provider, provider_id, user_id, identity_data) select 'email', id::text, id, jsonb_build_object('email', email) from auth.users`)
  /** Auth connects a provider account, as its callback does. Returns the refusal's hint, or null. */
  const auth = async (sql, params) => { await db.exec('set role supabase_auth_admin'); try { await db.query(sql, params); return null } catch (e) { await db.exec('rollback').catch(() => {}); return e.hint ?? e.message } finally { await db.exec('reset role') } }
  const arrives = (user, provider, who, email = `${who}@elsewhere.test`) => auth(`insert into auth.identities (provider, provider_id, user_id, identity_data) values ($1, $2, $3, $4)`,
    [provider, who, user, JSON.stringify({ email, email_verified: true, full_name: who, custom_claims: { global_name: `${who} the fan` } })])
  const signsIn = (provider, who) => auth(`update auth.identities set identity_data = identity_data || '{"seen": 1}' where provider = $1 and provider_id = $2`, [provider, who])
  const connected = async (user) => (await q(`select provider from auth.identities where user_id = $1 and provider <> 'email' order by 1`, [user])).map((r) => r.provider).join()
  const hash = (user, action, method, code) => sha(`${user}:${action}:${method}:${code}`)
  const allow = async (who, action, method, code = '123456') => { const sent = await server('request_method_code', who.user, who.session, action, method, hash(who.user, action, method, code)); if (sent.status !== 'sent') return sent.status; return (await server('confirm_method_code', who.user, who.session, action, method, hash(who.user, action, method, code))).status }
  const permitOf = async (user) => (await one('select id from private.sign_in_permits where user_id = $1', [user]))?.id ?? null
  const returned = async (who) => server('connection_returned', who.user, who.session, await permitOf(who.user))
  const forget = () => q('delete from private.account_codes')
  const ben = await signIn(BEN), cal = await signIn(CAL)

  await db.exec('grant select, delete on auth.users, auth.identities to supabase_auth_admin')
  await step('turned off: nothing can be started, and Auth connects by the same address as it does today', async () => every([
    (await allow(ben, 'connect', 'discord')) === 'off', (await call(ben, 'my_sign_in_methods')).on === false, (await arrives(CAL, 'google', 'cal-g')) === null, (await signsIn('google', 'cal-g')) === null]))
  await q(`update private.account_functions set is_on = true where name = 'linking'`)
  await step('turned on: Auth connects nothing by itself, with the same address or another; what was connected goes on working', async () => every([
    (await arrives(BEN, 'google', 'ben-g', 'ad-ben@example.test')) === 'sign_in_method_needs_code', (await arrives(BEN, 'discord', 'ben-d')) === 'sign_in_method_needs_code', (await connected(BEN)) === '', (await signsIn('google', 'cal-g')) === null]))
  await step('only the server starts it, for the member of that session; a wrong code allows nothing', async () => {
    const direct = await failure(() => call(ben, 'request_method_code', BEN, ben.session, 'connect', 'discord', sha('1')))
    const other = await server('request_method_code', BEN, cal.session, 'connect', 'discord', sha('1'))
    await server('request_method_code', BEN, ben.session, 'connect', 'discord', hash(BEN, 'connect', 'discord', '111111'))
    const wrong = await server('confirm_method_code', BEN, ben.session, 'connect', 'discord', hash(BEN, 'connect', 'discord', '222222'))
    // The code for one method is nothing for another: the hash is a different one.
    const elsewhere = await server('confirm_method_code', BEN, ben.session, 'connect', 'google', hash(BEN, 'connect', 'google', '111111'))
    return every([direct?.code === '42501', other.status === 'signed_out', wrong.status === 'wrong', elsewhere.status === 'wrong', (await q('select 1 from private.sign_in_permits')).length === 0, (await arrives(BEN, 'discord', 'ben-d')) === 'sign_in_method_needs_code'])
  })
  await step('with the code, exactly one account of that provider may come back, once, and it is held', async () => {
    await forget()
    const allowed = await allow(ben, 'connect', 'discord'), wrongProvider = await arrives(BEN, 'google', 'ben-g'), other = await arrives(CAL, 'discord', 'cal-d')
    const first = await arrives(BEN, 'discord', 'ben-d'), second = await arrives(BEN, 'discord', 'ben-d2')
    return every([allowed === 'allowed', wrongProvider === 'sign_in_method_needs_code', other === 'sign_in_method_needs_code', first === null, second === 'sign_in_method_needs_code',
      (await signsIn('discord', 'ben-d')) === 'sign_in_method_held', (await call(ben, 'my_sign_in_methods')).connections.length === 0])
  })
  await step('it cannot be confirmed before the browser that left is back, nor from another session', async () => {
    const early = await server('finish_connection', BEN, ben.session, true), unseen = await server('held_connection', BEN, ben.session), phone = await signIn(BEN)
    const elsewhere = await returned(phone)
    return every([early.status === 'expired', unseen === null, elsewhere.status === 'expired', (await signsIn('discord', 'ben-d')) === 'sign_in_method_held'])
  })
  await step('the member sees whose account came back; no takes it away, yes connects it, and the address of the account stays', async () => {
    await returned(ben)
    const seen = await server('held_connection', BEN, ben.session), no = await server('finish_connection', BEN, ben.session, false), gone = await connected(BEN)
    await forget(); await allow(ben, 'connect', 'discord'); await arrives(BEN, 'discord', 'ben-d'); await returned(ben)
    const yes = await server('finish_connection', BEN, ben.session, true), list = await call(ben, 'my_sign_in_methods')
    return every([seen.email === 'ben-d@elsewhere.test' && seen.name === 'ben-d the fan' && seen.provider === 'discord', no.status === 'cancelled', gone === '', yes.status === 'connected' && yes.email === 'ad-ben@example.test',
      (await signsIn('discord', 'ben-d')) === null, list.password === true && list.connections.length === 1 && !('email' in list), (await allow(ben, 'connect', 'discord')) === 'connected',
      (await server('finish_connection', BEN, ben.session, true)).status === 'expired'])
  })
  await step('only the code of this connection counts: of this member, from this provider, begun after the permit; not one of an email link', async () => {
    const without = (await server('connection_code_fits', BEN, ben.session, 'c1')).status
    await db.exec('create table if not exists auth.flow_state (id uuid default gen_random_uuid(), user_id uuid, auth_code text, provider_type text, created_at timestamptz default clock_timestamp()); grant select on auth.flow_state to postgres')
    await forget(); await allow(ben, 'connect', 'google'); await arrives(BEN, 'google', 'ben-g')
    const flow = (user, code, provider, at = '1 second') => q('insert into auth.flow_state (user_id, auth_code, provider_type, created_at) values ($1, $2, $3, clock_timestamp() + $4::interval)', [user, code, provider, at])
    await flow(BEN, 'mine', 'google'); await flow(BEN, 'link', 'magiclink'); await flow(BEN, 'other', 'discord'); await flow(CAL, 'theirs', 'google'); await flow(BEN, 'old', 'google', '-1 minute')
    const says = []; for (const code of ['mine', 'link', 'other', 'theirs', 'old', 'unknown', '']) says.push((await server('connection_code_fits', BEN, ben.session, code)).status)
    const direct = await failure(() => call(ben, 'connection_code_fits', BEN, ben.session, 'mine')), phone = (await server('connection_code_fits', BEN, randomUUID(), 'mine')).status
    // Between the two calls a new permit takes in another account: the answer about the first one counts for the first one only.
    const { permit } = await server('connection_code_fits', BEN, ben.session, 'mine'); await q('update private.sign_in_permits set id = gen_random_uuid() where user_id = $1', [BEN])
    const swapped = (await server('connection_returned', BEN, ben.session, permit)).status, nothing = (await server('connection_returned', BEN, ben.session, null)).status
    await q('drop table auth.flow_state'); await returned(ben); await server('finish_connection', BEN, ben.session, false)
    return (without === 'expired' && says.join() === 'yes,no,no,no,no,no,no' && direct?.code === '42501' && phone === 'expired' && swapped === 'expired' && nothing === 'expired') || { without, says, phone, swapped, nothing }
  })
  await step('one nobody confirms is taken away after ten minutes, and is refused until then', async () => {
    await forget(); await allow(ben, 'connect', 'google'); await arrives(BEN, 'google', 'ben-g')
    const young = await server('clear_unfinished_connections'); await q(`update private.sign_in_permits set expires_at = now() - interval '1 second'`)
    const late = await returned(ben), refused = await signsIn('google', 'ben-g'), cleared = await server('clear_unfinished_connections')
    return every([young === 0, late.status === 'expired', refused === 'sign_in_method_held', cleared === 1, (await connected(BEN)) === 'discord'])
  })
  await step('signing out, a suspension or a planned deletion on the way ends the permit', async () => {
    await forget(); const phone = await signIn(BEN); await allow(phone, 'connect', 'google'); await q('delete from auth.sessions where id = $1', [phone.session])
    const signedOut = await arrives(BEN, 'google', 'ben-g')
    await forget(); await allow(ben, 'connect', 'google'); await q(`insert into private.account_suspensions (user_id, reason) values ($1, 'x')`, [BEN]); const suspended = await arrives(BEN, 'google', 'ben-g')
    const none = await allow(ben, 'connect', 'google'); await q('delete from private.account_suspensions')
    return every([signedOut === 'sign_in_method_needs_code', suspended === 'sign_in_method_needs_code', none === 'signed_out'])
  })
  await step('Auth cannot remove a connection itself, whoever asks it', async () => (await auth(`delete from auth.identities where provider = 'discord' and provider_id = 'ben-d'`)) === 'sign_in_method_needs_code' || (await connected(BEN)))
  await step('removing needs its own code, ends the other sessions, and leaves the address', async () => {
    await forget(); const phone = await signIn(BEN)
    const removed = await allow(ben, 'remove', 'password'), left = (await q('select id from auth.sessions where user_id = $1', [BEN])).map((r) => r.id)
    const user = await one('select email, encrypted_password p, raw_app_meta_data a from auth.users where id = $1', [BEN])
    return every([removed === 'removed', left.join() === ben.session, user.email === 'ad-ben@example.test' && user.p === null, !left.includes(phone.session), (await call(ben, 'my_sign_in_methods')).password === false])
  })
  await step('the last way to sign in stays', async () => {
    await forget(); return (await allow(ben, 'remove', 'discord')) === 'last' && (await allow(ben, 'remove', 'password')) === 'not_connected' && (await connected(BEN)) === 'discord'
  })
  await step('one that is held does not count as another way to sign in', async () => {
    await forget(); await allow(ben, 'connect', 'google'); await arrives(BEN, 'google', 'ben-g')
    const held = await allow(ben, 'remove', 'discord'); await returned(ben); await server('finish_connection', BEN, ben.session, true)
    const now = await allow(ben, 'remove', 'discord'), meta = (await one('select raw_app_meta_data m from auth.users where id = $1', [BEN])).m
    return every([held === 'last', now === 'removed', (await connected(BEN)) === 'google', meta.providers.join() === 'email,google', meta.provider === 'email'])
  })
  await step('a password can be added only by whoever just proved the mailbox', async () => {
    await db.exec('create table if not exists auth.mfa_amr_claims (session_id uuid, authentication_method text, updated_at timestamptz); grant all on auth.mfa_amr_claims to postgres')
    const set = () => auth(`update auth.users set encrypted_password = 'new' where id = $1`, [BEN])
    const without = await set(); await q(`insert into auth.mfa_amr_claims values ($1, 'otp', now())`, [ben.session]); const proven = await set()
    return without === 'sign_in_method_needs_code' && proven === null || { without, proven }
  })
  await step('somebody who joined with Discord alone can change their address: Auth may note the new one, once and only theirs', async () => {
    await q('alter table auth.identities disable trigger sign_in_method_guard'); await q(`delete from auth.identities where user_id = $1`, [CAL]); await q(`insert into auth.identities (provider, provider_id, user_id, identity_data) values ('discord', 'cal-only', $1, '{"email": "ad-cal@example.test", "email_verified": true}')`, [CAL]); await q('alter table auth.identities enable trigger sign_in_method_guard')
    const strange = await arrives(CAL, 'email', CAL, 'someone@example.test'), own = await arrives(CAL, 'email', CAL, 'ad-cal@example.test'), twice = await arrives(CAL, 'email', 'again', 'ad-cal@example.test')
    return (strange === 'sign_in_method_needs_code' && own === null && twice === 'sign_in_method_needs_code') || { strange, own, twice }
  })
  await step('a new person can still join with a provider, and an account that goes takes its connections with it', async () => {
    const fresh = randomUUID()
    await q(`insert into public.invitations (email, token_hash, expires_at) values ('ad-new@example.test', encode(extensions.digest('new', 'sha256'), 'hex'), now() + interval '7 days')`)
    await q(`insert into auth.users (id, email, email_confirmed_at, raw_app_meta_data, raw_user_meta_data) values ($1, 'ad-new@example.test', now(), '{"provider":"email"}', '{"invite_token":"new","display_name":"New"}')`, [fresh])
    const first = await arrives(fresh, 'discord', 'new-d')
    await db.exec('begin'); await q(`select private.erase_account($1, true)`, [BEN]); const left = await connected(BEN); await db.exec('rollback')
    return first === null && left === '' || { first, left }
  })
}
